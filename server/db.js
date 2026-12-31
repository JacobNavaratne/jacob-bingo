import pg from 'pg'
import { hashPin } from './auth.js'
import {
  DEFAULT_PIN,
  DEFAULT_RESOLUTIONS,
  FREE_ID,
  SIZE,
} from './config.js'

const { Pool } = pg

export function createPool(connectionString) {
  let ssl
  try {
    const url = new URL(connectionString)
    const sslmode = url.searchParams.get('sslmode')
    if (sslmode && sslmode !== 'disable' && sslmode !== 'prefer') {
      ssl = { rejectUnauthorized: sslmode === 'verify-full' || sslmode === 'verify-ca' }
    }
  } catch {
    ssl = undefined
  }
  return new Pool({
    connectionString,
    ssl,
    max: 8,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  })
}

export async function migrate(pool) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    // Serialise migrations if two replicas boot at once.
    await client.query('SELECT pg_advisory_xact_lock(783421)')

    await client.query(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)

    await client.query(`
      CREATE TABLE IF NOT EXISTS squares (
        id INTEGER PRIMARY KEY,
        row INTEGER NOT NULL CHECK (row BETWEEN 0 AND ${SIZE - 1}),
        col INTEGER NOT NULL CHECK (col BETWEEN 0 AND ${SIZE - 1}),
        resolution TEXT NOT NULL DEFAULT '',
        public_visible BOOLEAN NOT NULL DEFAULT TRUE,
        completed BOOLEAN NOT NULL DEFAULT FALSE,
        completed_at TIMESTAMPTZ,
        UNIQUE (row, col)
      )
    `)

    await client.query(`
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        expires_at TIMESTAMPTZ NOT NULL
      )
    `)
    await client.query(
      'CREATE INDEX IF NOT EXISTS sessions_expires_idx ON sessions (expires_at)',
    )

    const nowIso = new Date().toISOString()
    for (let id = 0; id < SIZE * SIZE; id++) {
      const row = Math.floor(id / SIZE)
      const col = id % SIZE
      const isFree = id === FREE_ID
      const resolution = isFree ? '' : DEFAULT_RESOLUTIONS[id] || ''
      await client.query(
        `INSERT INTO squares (id, row, col, resolution, public_visible, completed, completed_at)
         VALUES ($1, $2, $3, $4, TRUE, $5, $6)
         ON CONFLICT (id) DO NOTHING`,
        [id, row, col, resolution, isFree, isFree ? nowIso : null],
      )
    }

    // The centre square is always empty, public and crossed off.
    await client.query(
      `UPDATE squares
       SET resolution = '', public_visible = TRUE, completed = TRUE,
           completed_at = COALESCE(completed_at, NOW())
       WHERE id = $1`,
      [FREE_ID],
    )

    const pin = await hashPin(DEFAULT_PIN)
    await client.query(
      `INSERT INTO settings (key, value) VALUES ('pin', $1::jsonb)
       ON CONFLICT (key) DO NOTHING`,
      [JSON.stringify(pin)],
    )
    await client.query(
      `INSERT INTO settings (key, value) VALUES ('public_enabled', 'true'::jsonb)
       ON CONFLICT (key) DO NOTHING`,
    )
    await client.query(
      `INSERT INTO settings (key, value) VALUES ('edit_cycle', '{"setupComplete":false,"requestedAt":null}'::jsonb)
       ON CONFLICT (key) DO NOTHING`,
    )
    await client.query(
      `INSERT INTO settings (key, value) VALUES ('slack_webhook_url', '""'::jsonb)
       ON CONFLICT (key) DO NOTHING`,
    )

    // Existing boards from before setup mode: let the owner set resolutions once before locking.
    await client.query(`
      UPDATE settings
      SET value = value || jsonb_build_object(
            'setupComplete',
            (value->'requestedAt' IS NOT NULL AND value->'requestedAt' <> 'null'::jsonb)
          ),
          updated_at = NOW()
      WHERE key = 'edit_cycle' AND NOT (value ? 'setupComplete')
    `)

    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

export async function resetDatabase(pool) {
  await pool.query('DROP TABLE IF EXISTS sessions, squares, settings CASCADE')
}

export async function getSettings(pool) {
  const { rows } = await pool.query('SELECT key, value FROM settings')
  const map = Object.fromEntries(rows.map((row) => [row.key, row.value]))
  return {
    pin: map.pin || null,
    publicEnabled: map.public_enabled === true,
    editCycle: map.edit_cycle || { setupComplete: false, requestedAt: null },
    slackWebhookUrl:
      typeof map.slack_webhook_url === 'string' ? map.slack_webhook_url : '',
  }
}

export async function setSetting(pool, key, value, client = pool) {
  await client.query(
    `INSERT INTO settings (key, value, updated_at)
     VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [key, JSON.stringify(value)],
  )
}

function mapSquare(row) {
  return {
    id: row.id,
    row: row.row,
    col: row.col,
    resolution: row.resolution,
    publicVisible: row.public_visible,
    completed: row.completed,
    completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : null,
  }
}

export async function listSquares(pool, client = pool) {
  const { rows } = await client.query(
    `SELECT id, row, col, resolution, public_visible, completed, completed_at
     FROM squares ORDER BY id`,
  )
  return rows.map(mapSquare)
}

export async function getSquare(pool, id, client = pool) {
  const { rows } = await client.query(
    `SELECT id, row, col, resolution, public_visible, completed, completed_at
     FROM squares WHERE id = $1`,
    [id],
  )
  return rows[0] ? mapSquare(rows[0]) : null
}
