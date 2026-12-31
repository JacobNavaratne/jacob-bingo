import express from 'express'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  clearSessionCookie,
  hashPin,
  hashToken,
  isValidPin,
  newSessionToken,
  readSessionToken,
  setSessionCookie,
  verifyPin,
} from './auth.js'
import { countLines, toAdminSquare, toPublicSquare } from './bingo.js'
import {
  FREE_ID,
  MAX_RESOLUTION_LENGTH,
  SESSION_TTL_MS,
  SIZE,
  YEAR,
} from './config.js'
import { getSettings, getSquare, listSquares, setSetting } from './db.js'
import { computeLock } from './lock.js'
import {
  createNotifier,
  escapeSlackText,
  isBotUserAgent,
  validateSlackWebhookUrl,
} from './notify.js'
import { shuffleArray } from './shuffle.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PUBLIC_DIR = path.join(__dirname, '..', 'public')

function iso(ms) {
  return new Date(ms).toISOString()
}

function parseId(value) {
  if (!/^\d+$/.test(String(value))) return null
  const id = Number(value)
  if (!Number.isInteger(id) || id < 0 || id >= SIZE * SIZE) return null
  return id
}

function makeLoginLimiter() {
  const WINDOW_MS = 15 * 60 * 1000
  const BLOCK_MS = 15 * 60 * 1000
  const MAX_FAILURES = 8
  const buckets = new Map()

  function check(ip, t) {
    const bucket = buckets.get(ip)
    if (!bucket) return { allowed: true }
    if (bucket.blockedUntil && bucket.blockedUntil > t) {
      return { allowed: false, retryAfterMs: bucket.blockedUntil - t }
    }
    return { allowed: true }
  }

  function fail(ip, t) {
    let bucket = buckets.get(ip)
    if (!bucket || t - bucket.firstFailAt > WINDOW_MS) {
      bucket = { failures: 0, firstFailAt: t, blockedUntil: 0 }
    }
    bucket.failures += 1
    if (bucket.failures >= MAX_FAILURES) bucket.blockedUntil = t + BLOCK_MS
    buckets.set(ip, bucket)
    if (buckets.size > 2000) {
      for (const [key, value] of buckets) {
        if ((value.blockedUntil || value.firstFailAt + WINDOW_MS) < t) buckets.delete(key)
      }
    }
  }

  function reset(ip) {
    buckets.delete(ip)
  }

  return { check, fail, reset }
}

export function createApp({
  pool,
  now = () => Date.now(),
  notifier = null,
  shuffle = shuffleArray,
}) {
  const app = express()
  const production = process.env.NODE_ENV === 'production'
  const loginLimiter = makeLoginLimiter()
  const slack = notifier || createNotifier({ pool })

  app.disable('x-powered-by')
  app.set('trust proxy', 1)

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    )
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
        "object-src 'none'",
        "img-src 'self' data:",
        "font-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "script-src 'self'",
        "connect-src 'self'",
      ].join('; '),
    )
    const proto = String(req.headers['x-forwarded-proto'] || '')
      .split(',')[0]
      .trim()
      .toLowerCase()
    if (production || req.secure || proto === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload')
    }
    next()
  })

  // Force HTTPS when the proxy tells us the request arrived over plain HTTP.
  app.use((req, res, next) => {
    if (req.path === '/healthz') return next()
    const proto = String(req.headers['x-forwarded-proto'] || '')
      .split(',')[0]
      .trim()
      .toLowerCase()
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
      .split(',')[0]
      .trim()
    if (proto === 'http' && host) {
      return res.redirect(308, `https://${host}${req.originalUrl}`)
    }
    next()
  })

  app.use(express.json({ limit: '32kb' }))
  app.use(
    express.static(PUBLIC_DIR, {
      index: false,
      dotfiles: 'ignore',
      etag: true,
      maxAge: 0,
      setHeaders(res, filePath) {
        if (/\.(woff2|svg)$/.test(filePath)) {
          res.setHeader('Cache-Control', 'public, max-age=86400')
        } else {
          res.setHeader('Cache-Control', 'no-cache')
        }
      },
    }),
  )

  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store')
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next()
    const origin = req.headers.origin
    if (!origin) return next()
    let originHost
    try {
      originHost = new URL(origin).host
    } catch {
      return res.status(403).json({ error: 'bad_origin' })
    }
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
      .split(',')[0]
      .trim()
    if (originHost !== host) return res.status(403).json({ error: 'bad_origin' })
    next()
  })

  async function loadSession(req) {
    const token = readSessionToken(req)
    if (!token) return null
    const tokenHash = hashToken(token)
    const t = now()
    const { rows } = await pool.query(
      'SELECT token_hash, expires_at FROM sessions WHERE token_hash = $1',
      [tokenHash],
    )
    const row = rows[0]
    if (!row) return null
    if (new Date(row.expires_at).getTime() <= t) {
      await pool.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash])
      return null
    }
    return { tokenHash }
  }

  async function requireAuth(req, res, next) {
    const session = await loadSession(req)
    if (!session) return res.status(401).json({ error: 'unauthorized' })
    req.session = session
    next()
  }

  async function buildPublicBoard(t = now()) {
    const settings = await getSettings(pool)
    const base = {
      year: YEAR,
      serverNow: iso(t),
    }
    if (!settings.publicEnabled) {
      return {
        ...base,
        publicEnabled: false,
        squares: [],
        lines: { count: 0, total: 12 },
      }
    }
    const squares = (await listSquares(pool)).map(toPublicSquare)
    const lines = countLines(squares)
    return {
      ...base,
      publicEnabled: true,
      squares,
      lines: { count: lines.count, total: lines.total },
    }
  }

  async function buildAdminBoard(t = now()) {
    const settings = await getSettings(pool)
    const squares = (await listSquares(pool)).map(toAdminSquare)
    const lines = countLines(squares)
    return {
      year: YEAR,
      serverNow: iso(t),
      publicEnabled: settings.publicEnabled,
      squares,
      lines: { count: lines.count, total: lines.total },
      lock: computeLock(settings.editCycle, t),
      slackWebhookUrl: settings.slackWebhookUrl,
    }
  }

  app.get('/healthz', (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.json({ ok: true })
  })

  app.get('/', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache')
    res.sendFile(path.join(PUBLIC_DIR, 'index.html'))
    if (req.method === 'GET' && !isBotUserAgent(req.get('user-agent'))) {
      slack.notify({
        text: '👀 someone opened jacob bingo',
        throttleKey: `site-open:${req.ip || 'unknown'}`,
        throttleMs: 60_000,
      })
    }
  })

  app.get('/login', async (req, res) => {
    const session = await loadSession(req)
    if (session) return res.redirect(302, '/admin')
    res.setHeader('Cache-Control', 'no-cache')
    res.sendFile(path.join(PUBLIC_DIR, 'login.html'))
  })

  app.get('/admin', async (req, res) => {
    const session = await loadSession(req)
    if (!session) return res.redirect(302, '/login?next=/admin')
    res.setHeader('Cache-Control', 'no-cache')
    res.sendFile(path.join(PUBLIC_DIR, 'admin.html'))
  })

  app.get('/api/session', async (req, res) => {
    const session = await loadSession(req)
    res.json({ authenticated: Boolean(session) })
  })

  app.get('/api/board', async (req, res) => {
    res.json(await buildPublicBoard(now()))
  })

  app.get('/api/admin/board', requireAuth, async (req, res) => {
    res.json(await buildAdminBoard(now()))
  })

  app.post('/api/login', async (req, res) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown'
    const t = now()
    const limit = loginLimiter.check(ip, t)
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(Math.ceil(limit.retryAfterMs / 1000)))
      return res.status(429).json({
        error: 'too_many_attempts',
        retryAfterMs: limit.retryAfterMs,
      })
    }

    const pin = req.body?.pin
    if (!isValidPin(pin)) {
      loginLimiter.fail(ip, t)
      slack.notify({
        text: '🚨 failed owner login attempt',
        throttleKey: 'login-failed',
        throttleMs: 60_000,
      })
      return res.status(401).json({ error: 'invalid_pin' })
    }

    const settings = await getSettings(pool)
    const ok = await verifyPin(pin, settings.pin)
    if (!ok) {
      loginLimiter.fail(ip, t)
      slack.notify({
        text: '🚨 failed owner login attempt',
        throttleKey: 'login-failed',
        throttleMs: 60_000,
      })
      return res.status(401).json({ error: 'invalid_pin' })
    }

    loginLimiter.reset(ip)
    await pool.query('DELETE FROM sessions WHERE expires_at <= $1', [iso(t)])

    const token = newSessionToken()
    const tokenHash = hashToken(token)
    await pool.query(
      'INSERT INTO sessions (token_hash, created_at, expires_at) VALUES ($1, $2, $3)',
      [tokenHash, iso(t), iso(t + SESSION_TTL_MS)],
    )
    setSessionCookie(req, res, token, SESSION_TTL_MS)
    slack.notify({ text: '🔐 owner signed in' })
    res.json({ ok: true })
  })

  app.post('/api/logout', async (req, res) => {
    const session = await loadSession(req)
    if (session) {
      await pool.query('DELETE FROM sessions WHERE token_hash = $1', [session.tokenHash])
      slack.notify({ text: '👋 owner signed out' })
    }
    clearSessionCookie(req, res)
    res.json({ ok: true })
  })

  app.post('/api/admin/squares/:id', requireAuth, async (req, res) => {
    const id = parseId(req.params.id)
    if (id === null) return res.status(400).json({ error: 'bad_square_id' })
    if (id === FREE_ID) return res.status(400).json({ error: 'free_square' })

    const current = await getSquare(pool, id)
    if (!current) return res.status(404).json({ error: 'not_found' })
    const squaresBefore = await listSquares(pool)
    const linesBefore = countLines(squaresBefore)

    const body = req.body ?? {}
    const next = { ...current }
    let resolutionChanged = false

    if ('resolution' in body) {
      if (typeof body.resolution !== 'string') {
        return res.status(400).json({ error: 'bad_resolution' })
      }
      const text = body.resolution.trim()
      if (!text) return res.status(400).json({ error: 'empty_resolution' })
      if (Array.from(text).length > MAX_RESOLUTION_LENGTH) {
        return res.status(400).json({ error: 'resolution_too_long' })
      }
      if (text !== current.resolution) {
        resolutionChanged = true
        next.resolution = text
      }
    }

    if ('publicVisible' in body) {
      if (typeof body.publicVisible !== 'boolean') {
        return res.status(400).json({ error: 'bad_public_visible' })
      }
      next.publicVisible = body.publicVisible
    }

    if ('completed' in body) {
      if (typeof body.completed !== 'boolean') {
        return res.status(400).json({ error: 'bad_completed' })
      }
      next.completed = body.completed
    }

    if (resolutionChanged) {
      const settings = await getSettings(pool)
      const lock = computeLock(settings.editCycle, now())
      if (!lock.canEdit) {
        return res.status(409).json({ error: 'edit_locked', lock })
      }
    }

    if (next.completed !== current.completed) {
      next.completedAt = next.completed ? iso(now()) : null
    }

    await pool.query(
      `UPDATE squares
       SET resolution = $2, public_visible = $3, completed = $4, completed_at = $5
       WHERE id = $1`,
      [id, next.resolution, next.publicVisible, next.completed, next.completedAt],
    )

    const board = await buildAdminBoard(now())

    if (resolutionChanged) {
      slack.notify({
        text: `✏️ resolution updated (square ${id + 1})\nold: ${escapeSlackText(current.resolution)}\nnew: ${escapeSlackText(next.resolution)}`,
      })
    }
    if (next.completed !== current.completed) {
      slack.notify({
        text: next.completed
          ? `✅ crossed off: ${escapeSlackText(next.resolution)}`
          : `↩️ un-crossed: ${escapeSlackText(next.resolution)}`,
      })
    }
    if (next.completed && !current.completed && board.lines.count > linesBefore.count) {
      const lineText =
        board.lines.count === 1 ? 'first bingo line!' : `${board.lines.count} bingo lines!`
      slack.notify({ text: `🎉 ${lineText}` })
    }
    if (next.publicVisible !== current.publicVisible) {
      slack.notify({
        text: next.publicVisible
          ? `👁️ visible on public: ${escapeSlackText(next.resolution)}`
          : `🙈 hidden from public: ${escapeSlackText(next.resolution)}`,
      })
    }

    res.json(board)
  })

  app.post('/api/admin/board-public', requireAuth, async (req, res) => {
    const value = req.body?.publicEnabled
    if (typeof value !== 'boolean') return res.status(400).json({ error: 'bad_value' })
    await setSetting(pool, 'public_enabled', value)
    slack.notify({
      text: value ? '🌐 public board turned on' : '🙈 public board turned off',
    })
    res.json(await buildAdminBoard(now()))
  })

  app.post('/api/admin/setup/lock', requireAuth, async (req, res) => {
    const t = now()
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const cycleResult = await client.query(
        "SELECT value FROM settings WHERE key = 'edit_cycle' FOR UPDATE",
      )
      const editCycle =
        cycleResult.rows[0]?.value || { setupComplete: false, requestedAt: null }
      const lock = computeLock(editCycle, t)
      if (lock.phase !== 'setup') {
        await client.query('ROLLBACK')
        return res.status(409).json({ error: 'setup_already_locked', lock })
      }

      const { rows } = await client.query(
        `SELECT id, resolution, public_visible, completed, completed_at
         FROM squares
         WHERE id <> $1
         ORDER BY id
         FOR UPDATE`,
        [FREE_ID],
      )
      const positions = rows.map((row) => row.id)
      const tiles = rows.map((row) => ({
        resolution: row.resolution,
        publicVisible: row.public_visible,
        completed: row.completed,
        completedAt: row.completed_at,
      }))
      const shuffled = shuffle(tiles)
      for (let i = 0; i < positions.length; i++) {
        const tile = shuffled[i]
        await client.query(
          `UPDATE squares
           SET resolution = $2, public_visible = $3, completed = $4, completed_at = $5
           WHERE id = $1`,
          [positions[i], tile.resolution, tile.publicVisible, tile.completed, tile.completedAt],
        )
      }

      await setSetting(pool, 'edit_cycle', { setupComplete: true, requestedAt: null }, client)
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {})
      throw error
    } finally {
      client.release()
    }

    slack.notify({ text: '🔒 resolutions locked in and shuffled' })
    res.json(await buildAdminBoard(t))
  })

  app.post('/api/admin/edit-window/request', requireAuth, async (req, res) => {
    const t = now()
    const settings = await getSettings(pool)
    const lock = computeLock(settings.editCycle, t)
    if (!lock.canRequest) {
      return res.status(409).json({ error: 'wait_not_available', lock })
    }
    await setSetting(pool, 'edit_cycle', { setupComplete: true, requestedAt: t })
    slack.notify({ text: '⏳ 1-hour edit wait started' })
    res.json(await buildAdminBoard(t))
  })

  app.post('/api/admin/pin', requireAuth, async (req, res) => {
    const { currentPin, newPin } = req.body ?? {}
    if (!isValidPin(currentPin) || !isValidPin(newPin)) {
      return res.status(400).json({ error: 'invalid_pin_format' })
    }
    const settings = await getSettings(pool)
    const ok = await verifyPin(currentPin, settings.pin)
    if (!ok) return res.status(400).json({ error: 'wrong_current_pin' })

    const hashed = await hashPin(newPin)
    const t = now()
    const token = newSessionToken()
    const tokenHash = hashToken(token)
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await setSetting(pool, 'pin', hashed, client)
      await client.query('DELETE FROM sessions')
      await client.query(
        'INSERT INTO sessions (token_hash, created_at, expires_at) VALUES ($1, $2, $3)',
        [tokenHash, iso(t), iso(t + SESSION_TTL_MS)],
      )
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {})
      throw error
    } finally {
      client.release()
    }
    setSessionCookie(req, res, token, SESSION_TTL_MS)
    slack.notify({ text: '🔑 owner PIN changed' })
    res.json({ ok: true })
  })

  app.post('/api/admin/slack', requireAuth, async (req, res) => {
    const raw = req.body?.webhookUrl
    if (typeof raw !== 'string') {
      return res.status(400).json({ error: 'invalid_webhook_url' })
    }
    const trimmed = raw.trim()
    let value = ''
    if (trimmed) {
      const valid = validateSlackWebhookUrl(trimmed)
      if (!valid) return res.status(400).json({ error: 'invalid_webhook_url' })
      value = valid
    }
    await setSetting(pool, 'slack_webhook_url', value)
    res.json(await buildAdminBoard(now()))
  })

  app.post('/api/admin/slack/test', requireAuth, async (req, res) => {
    const raw = req.body?.webhookUrl
    let url = typeof raw === 'string' ? raw.trim() : ''
    if (!url) {
      const settings = await getSettings(pool)
      url = settings.slackWebhookUrl
    }
    const valid = validateSlackWebhookUrl(url)
    if (!valid) return res.status(400).json({ error: 'invalid_webhook_url' })
    try {
      await slack.sendTest(valid)
      res.json({ ok: true })
    } catch (error) {
      console.error(`[bingo] slack test failed: ${error.message}`)
      res.status(502).json({ error: 'webhook_failed' })
    }
  })

  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'not_found' })
  })

  app.use((req, res) => {
    res.status(404).type('text/plain').send('not found')
  })

  // eslint-disable-next-line no-unused-vars
  app.use((error, req, res, next) => {
    if (error?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'bad_json' })
    }
    if (error?.type === 'entity.too.large') {
      return res.status(413).json({ error: 'too_large' })
    }
    console.error('[bingo] unhandled error:', error)
    if (res.headersSent) return next(error)
    res.status(500).json({ error: 'server_error' })
  })

  return app
}
