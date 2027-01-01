import pg from 'pg'
import { hashPin } from './auth.js'
import { DEFAULT_PIN, DEFAULT_RESOLUTIONS, SIZE } from './config.js'

const { Pool } = pg

const TOTAL = SIZE * SIZE
const LEGACY_FILLER = /^(?:🏃\s*)?filler(?:\s+one)?$/i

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

async function insertSquare(client, id, resolution, publicVisible, completed, completedAt) {
  await client.query(
    `INSERT INTO squares (id, row, col, resolution, public_visible, completed, completed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      id,
      Math.floor(id / SIZE),
      id % SIZE,
      resolution,
      publicVisible,
      completed,
      completedAt,
    ],
  )
}

async function seedBoard(client) {
  for (let id = 0; id < TOTAL; id++) {
    await insertSquare(client, id, DEFAULT_RESOLUTIONS[id] || '', true, false, null)
  }
}

/**
 * Migrate an old 5x5 board (with a free centre square) to a 4x4 board.
 * Custom resolutions are kept first; duplicate "filler one" placeholders fill the rest
 * and any extras are only dropped after all real resolutions are placed.
 */
async function migrateLegacy5x5(client) {
  const { rows } = await client.query(
    `SELECT id, row, col, resolution, public_visible, completed, completed_at
     FROM squares ORDER BY row, col, id`,
  )
  const nonFree = rows.filter((row) => !(row.row === 2 && row.col === 2))
  const isFiller = (row) => {
    const text = String(row.resolution || '').trim()
    return !text || LEGACY_FILLER.test(text)
  }
  const real = nonFree.filter((row) => !isFiller(row))
  const fillers = nonFree.filter(isFiller)

  let chosen = [...real]
  if (chosen.length > TOTAL) {
    const overflow = chosen.slice(TOTAL).map((row) => row.resolution)
    chosen = chosen.slice(0, TOTAL)
    await client.query(
      `INSERT INTO settings (key, value, updated_at)
       VALUES ('legacy_overflow_resolutions', $1::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [JSON.stringify(overflow)],
    )
  } else {
    chosen = [...chosen, ...fillers.slice(0, TOTAL - chosen.length)]
  }
  while (chosen.length < TOTAL) {
    chosen.push({
      resolution: DEFAULT_RESOLUTIONS[chosen.length] || '',
      public_visible: true,
      completed: false,
      completed_at: null,
    })
  }

  await client.query('DELETE FROM squares')
  for (let id = 0; id < TOTAL; id++) {
    const tile = chosen[id]
    await insertSquare(
      client,
      id,
      tile.resolution,
      tile.public_visible,
      tile.completed,
      tile.completed_at,
    )
  }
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

    const gridSizeResult = await client.query(
      "SELECT value FROM settings WHERE key = 'grid_size'",
    )
    const countResult = await client.query('SELECT COUNT(*)::int AS count FROM squares')
    const squareCount = countResult.rows[0].count

    if (!gridSizeResult.rows.length) {
      if (squareCount > 0) {
        await migrateLegacy5x5(client)
      } else {
        await seedBoard(client)
      }
      await client.query(
        `INSERT INTO settings (key, value, updated_at)
         VALUES ('grid_size', $1::jsonb, NOW())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
        [JSON.stringify(SIZE)],
      )
    } else if (Number(gridSizeResult.rows[0].value) !== SIZE) {
      await migrateLegacy5x5(client)
      await client.query(
        "UPDATE settings SET value = $1::jsonb, updated_at = NOW() WHERE key = 'grid_size'",
        [JSON.stringify(SIZE)],
      )
    } else if (squareCount === 0) {
      await seedBoard(client)
    }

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
