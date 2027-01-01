import test, { after, afterEach, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from '../server/app.js'
import { createPool, migrate, resetDatabase } from '../server/db.js'

const user = encodeURIComponent(process.env.USER || 'postgres')
const testUrl =
  process.env.TEST_DATABASE_URL ||
  `postgresql://${user}@localhost:5432/jacob_bingo_test`

const BASE_CLOCK = Date.UTC(2027, 0, 1, 12, 0, 0)
let pool
let server
let baseUrl
let clock
let events
let testSends
let testShouldFail
let fakeNotifier

function makeRequest() {
  return async function request(path, options = {}) {
    const headers = { ...(options.headers || {}) }
    if (options.cookie) headers.cookie = options.cookie
    if (options.ip) headers['x-forwarded-for'] = options.ip
    let body
    if (options.body !== undefined) {
      headers['content-type'] = 'application/json'
      body = JSON.stringify(options.body)
    }
    const res = await fetch(baseUrl + path, {
      method: options.method || 'GET',
      headers,
      body,
      redirect: options.redirect || 'follow',
    })
    const text = await res.text()
    let data = null
    try {
      data = JSON.parse(text)
    } catch {
      data = null
    }
    return { res, data, text }
  }
}

let request

async function login(pin = '201205', ip = '10.0.0.1') {
  const { res } = await request('/api/login', {
    method: 'POST',
    body: { pin },
    ip,
  })
  assert.equal(res.status, 200)
  const setCookie = res.headers.getSetCookie?.()[0] || res.headers.get('set-cookie')
  return setCookie.split(';')[0]
}

before(() => {
  pool = createPool(testUrl)
})

beforeEach(async () => {
  await resetDatabase(pool)
  await migrate(pool)
  clock = BASE_CLOCK
  events = []
  testSends = []
  testShouldFail = false
  fakeNotifier = {
    notify(event) {
      events.push(event)
    },
    async sendTest(url, text) {
      if (testShouldFail) throw new Error('fake webhook failure')
      testSends.push({ url, text })
    },
  }
  const app = createApp({
    pool,
    now: () => clock,
    notifier: fakeNotifier,
    shuffle: (items) => [...items].reverse(),
  })
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve)
  })
  baseUrl = `http://127.0.0.1:${server.address().port}`
  request = makeRequest()
})

afterEach(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve))
    server = null
  }
})

after(async () => {
  await pool.end()
})

test('public board is seeded as a 4x4 grid with no centre block, and is safe', async () => {
  const { res, data, text } = await request('/api/board')
  assert.equal(res.status, 200)
  assert.equal(data.year, 2027)
  assert.equal(data.publicEnabled, true)
  assert.equal(data.squares.length, 16)
  assert.ok(data.squares.every((square) => !('isFree' in square)))
  assert.equal(data.lines.count, 0)
  assert.equal(data.lines.total, 10)
  assert.ok(!text.includes('"pin"'))
  assert.ok(!text.includes('salt'))
  assert.ok(!text.includes('hash'))
  assert.ok(!text.includes('publicVisible'))
  assert.ok(data.squares.every((square) => !('publicVisible' in square)))
  assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/)
  assert.match(res.headers.get('content-security-policy'), /script-src 'self'/)
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(res.headers.get('x-frame-options'), 'DENY')
  assert.equal(res.headers.get('cache-control'), 'no-store')
})

test('pages and admin redirect behave', async () => {
  const home = await request('/', { headers: { 'user-agent': 'Mozilla/5.0' } })
  assert.equal(home.res.status, 200)
  assert.match(home.text, /jacob bingo/)
  assert.match(home.text, /apple-touch-icon/)
  assert.match(home.text, /site\.webmanifest/)
  assert.equal(home.res.headers.get('cache-control'), 'no-cache')
  assert.ok(events.some((event) => event.text.includes('opened jacob bingo')))

  events.length = 0
  const botHome = await request('/', { headers: { 'user-agent': 'Slackbot-LinkExpanding 1.0' } })
  assert.equal(botHome.res.status, 200)
  assert.equal(events.length, 0)

  const touchIcon = await request('/apple-touch-icon.png')
  assert.equal(touchIcon.res.status, 200)
  assert.equal(touchIcon.res.headers.get('content-type'), 'image/png')

  const manifest = await request('/site.webmanifest')
  assert.equal(manifest.res.status, 200)
  assert.equal(manifest.data.short_name, 'bingo')
  assert.equal(manifest.data.icons.length, 3)

  const admin = await request('/admin', { redirect: 'manual' })
  assert.equal(admin.res.status, 302)
  assert.equal(admin.res.headers.get('location'), '/login?next=/admin')

  const loginPage = await request('/login')
  assert.equal(loginPage.res.status, 200)
  assert.match(loginPage.text, /owner pin/)

  const missing = await request('/api/nope')
  assert.equal(missing.res.status, 404)
  assert.equal(missing.data.error, 'not_found')
})

test('admin requires auth, login works, session cookie flags are set, logout revokes', async () => {
  let r = await request('/api/admin/board')
  assert.equal(r.res.status, 401)

  r = await request('/api/login', {
    method: 'POST',
    body: { pin: '000000' },
    ip: '10.0.0.2',
  })
  assert.equal(r.res.status, 401)
  assert.equal(r.data.error, 'invalid_pin')

  r = await request('/api/login', {
    method: 'POST',
    body: { pin: '201205' },
    ip: '10.0.0.2',
  })
  assert.equal(r.res.status, 200)
  const setCookie = r.res.headers.getSetCookie?.()[0] || r.res.headers.get('set-cookie')
  assert.match(setCookie, /HttpOnly/)
  assert.match(setCookie, /SameSite=Lax/)
  assert.match(setCookie, /Path=\//)
  const cookie = setCookie.split(';')[0]

  r = await request('/api/admin/board', { cookie })
  assert.equal(r.res.status, 200)
  assert.equal(r.data.squares.length, 16)
  assert.equal(r.data.lock.phase, 'setup')
  assert.equal(r.data.lock.canRequest, false)
  assert.equal(r.data.lock.canEdit, true)
  assert.equal(r.data.lock.setupComplete, false)

  r = await request('/api/logout', { method: 'POST', cookie })
  assert.equal(r.res.status, 200)
  r = await request('/api/admin/board', { cookie })
  assert.equal(r.res.status, 401)
})

test('hidden squares still count for bingo publicly and wording never leaks', async () => {
  const cookie = await login('201205', '10.0.0.3')
  for (let id = 0; id <= 3; id++) {
    const body = { completed: true }
    if (id === 0) body.publicVisible = false
    const r = await request(`/api/admin/squares/${id}`, {
      method: 'POST',
      cookie,
      body,
    })
    assert.equal(r.res.status, 200)
  }

  let pub = await request('/api/board')
  assert.equal(pub.data.lines.count, 1)
  const hidden = pub.data.squares.find((square) => square.id === 0)
  assert.equal(hidden.hidden, true)
  assert.equal(hidden.completed, true)
  assert.equal(hidden.resolution, null)
  assert.ok(!pub.text.includes('Ship a project that strangers actually use'))

  let r = await request('/api/admin/board-public', {
    method: 'POST',
    cookie,
    body: { publicEnabled: false },
  })
  assert.equal(r.res.status, 200)
  assert.equal(r.data.publicEnabled, false)

  pub = await request('/api/board')
  assert.equal(pub.data.publicEnabled, false)
  assert.equal(pub.data.squares.length, 0)
  assert.equal(pub.data.lines.count, 0)
  assert.equal(pub.data.lines.total, 10)
  assert.ok(!pub.text.includes('Ship a project'))

  const admin = await request('/api/admin/board', { cookie })
  assert.equal(admin.data.squares.length, 16)
  assert.ok(admin.data.squares[0].resolution.includes('Ship a project'))

  r = await request('/api/admin/board-public', {
    method: 'POST',
    cookie,
    body: { publicEnabled: true },
  })
  assert.equal(r.res.status, 200)
  assert.equal(r.data.publicEnabled, true)
  pub = await request('/api/board')
  assert.equal(pub.data.publicEnabled, true)
  assert.ok(!pub.text.includes('Ship a project that strangers actually use'))
})

test('setup allows setting resolutions, then lock in runs the wait 1h, open 3h, cooldown 2h cycle', async () => {
  const cookie = await login('201205', '10.0.0.4')
  const hour = 60 * 60 * 1000

  // Fresh board: wording is editable before locking in.
  let r = await request('/api/admin/squares/0', {
    method: 'POST',
    cookie,
    body: { resolution: 'New wording' },
  })
  assert.equal(r.res.status, 200)
  assert.equal(r.data.lock.phase, 'setup')
  assert.equal(r.data.lock.canEdit, true)

  let pub = await request('/api/board')
  assert.equal(pub.data.squares.find((square) => square.id === 0).resolution, 'New wording')

  r = await request('/api/admin/edit-window/request', { method: 'POST', cookie })
  assert.equal(r.res.status, 409)

  // Non-wording edits work too.
  r = await request('/api/admin/squares/1', {
    method: 'POST',
    cookie,
    body: { publicVisible: false, completed: true },
  })
  assert.equal(r.res.status, 200)
  assert.equal(r.data.squares[1].completed, true)
  assert.equal(r.data.squares[1].publicVisible, false)

  // Lock in resolutions: now wording is locked until a requested window.
  r = await request('/api/admin/setup/lock', { method: 'POST', cookie })
  assert.equal(r.res.status, 200)
  assert.equal(r.data.lock.phase, 'locked')
  assert.equal(r.data.lock.canRequest, true)
  assert.equal(r.data.lock.canEdit, false)

  r = await request('/api/admin/setup/lock', { method: 'POST', cookie })
  assert.equal(r.res.status, 409)
  assert.equal(r.data.error, 'setup_already_locked')

  r = await request('/api/admin/squares/0', {
    method: 'POST',
    cookie,
    body: { resolution: 'Blocked wording' },
  })
  assert.equal(r.res.status, 409)
  assert.equal(r.data.error, 'edit_locked')

  // Non-wording edits still work while locked.
  r = await request('/api/admin/squares/2', {
    method: 'POST',
    cookie,
    body: { completed: true },
  })
  assert.equal(r.res.status, 200)

  r = await request('/api/admin/edit-window/request', { method: 'POST', cookie })
  assert.equal(r.res.status, 200)
  assert.equal(r.data.lock.phase, 'waiting')
  assert.equal(r.data.lock.requestedAt, BASE_CLOCK)

  r = await request('/api/admin/edit-window/request', { method: 'POST', cookie })
  assert.equal(r.res.status, 409)
  assert.equal(r.data.error, 'wait_not_available')

  clock = BASE_CLOCK + 59 * 60 * 1000
  r = await request('/api/admin/squares/0', {
    method: 'POST',
    cookie,
    body: { resolution: 'Too early' },
  })
  assert.equal(r.res.status, 409)
  r = await request('/api/admin/board', { cookie })
  assert.equal(r.data.lock.phase, 'waiting')
  assert.equal(r.data.lock.remainingMs, 60 * 1000)

  clock = BASE_CLOCK + hour
  r = await request('/api/admin/board', { cookie })
  assert.equal(r.data.lock.phase, 'open')
  assert.equal(r.data.lock.canEdit, true)

  r = await request('/api/admin/squares/0', {
    method: 'POST',
    cookie,
    body: { resolution: 'Final wording' },
  })
  assert.equal(r.res.status, 200)
  assert.equal(r.data.squares.find((square) => square.id === 0).resolution, 'Final wording')

  pub = await request('/api/board')
  assert.equal(
    pub.data.squares.find((square) => square.id === 0).resolution,
    'Final wording',
  )

  clock = BASE_CLOCK + 4 * hour
  r = await request('/api/admin/board', { cookie })
  assert.equal(r.data.lock.phase, 'cooldown')
  assert.equal(r.data.lock.canEdit, false)

  r = await request('/api/admin/squares/0', {
    method: 'POST',
    cookie,
    body: { resolution: 'Blocked again' },
  })
  assert.equal(r.res.status, 409)

  r = await request('/api/admin/edit-window/request', { method: 'POST', cookie })
  assert.equal(r.res.status, 409)

  // Crossing off still allowed during cooldown.
  r = await request('/api/admin/squares/3', {
    method: 'POST',
    cookie,
    body: { completed: true },
  })
  assert.equal(r.res.status, 200)

  clock = BASE_CLOCK + 6 * hour
  r = await request('/api/admin/board', { cookie })
  assert.equal(r.data.lock.phase, 'locked')
  assert.equal(r.data.lock.canRequest, true)
  assert.equal(r.data.lock.requestedAt, null)

  r = await request('/api/admin/edit-window/request', { method: 'POST', cookie })
  assert.equal(r.res.status, 200)
  assert.equal(r.data.lock.phase, 'waiting')
  assert.equal(r.data.lock.requestedAt, clock)

  r = await request('/api/admin/squares/16', {
    method: 'POST',
    cookie,
    body: { completed: false },
  })
  assert.equal(r.res.status, 400)
  assert.equal(r.data.error, 'bad_square_id')
})

test('locking in setup shuffles tiles across all 16 positions', async () => {
  const cookie = await login('201205', '10.0.0.15')

  // Make one tile distinctive, including visibility, to prove whole tiles move.
  let r = await request('/api/admin/squares/0', {
    method: 'POST',
    cookie,
    body: { resolution: 'Tile zero', publicVisible: false },
  })
  assert.equal(r.res.status, 200)

  const before = await request('/api/admin/board', { cookie })
  const beforeTiles = before.data.squares.map((square) => square.resolution)
  const lastBefore = before.data.squares.find((square) => square.id === 15)

  r = await request('/api/admin/setup/lock', { method: 'POST', cookie })
  assert.equal(r.res.status, 200)
  const after = r.data

  assert.equal(after.squares.length, 16)
  const afterTiles = after.squares.map((square) => square.resolution)
  assert.deepEqual(afterTiles, [...beforeTiles].reverse())
  assert.deepEqual([...afterTiles].sort(), [...beforeTiles].sort())

  const square15 = after.squares.find((square) => square.id === 15)
  assert.equal(square15.resolution, 'Tile zero')
  assert.equal(square15.publicVisible, false)
  const square0 = after.squares.find((square) => square.id === 0)
  assert.equal(square0.resolution, lastBefore.resolution)

  const pub = await request('/api/board')
  assert.equal(pub.data.squares.find((square) => square.id === 15).resolution, null)
  assert.equal(pub.data.squares.find((square) => square.id === 15).hidden, true)
  assert.equal(pub.data.squares.find((square) => square.id === 0).resolution, lastBefore.resolution)
})

test('fresh shuffle preserves items and uses the random source', async () => {
  const { shuffleArray } = await import('../server/shuffle.js')
  const original = ['a', 'b', 'c', 'd']
  const shuffled = shuffleArray(original, () => 0)
  assert.deepEqual(shuffled, ['b', 'c', 'd', 'a'])
  assert.deepEqual([...shuffled].sort(), [...original].sort())
  assert.deepEqual(original, ['a', 'b', 'c', 'd'])
})

test('changing the PIN rotates sessions and replaces the old PIN', async () => {
  const cookieA = await login('201205', '10.0.0.5')
  const cookieB = await login('201205', '10.0.0.6')

  let r = await request('/api/admin/pin', {
    method: 'POST',
    cookie: cookieA,
    body: { currentPin: '000000', newPin: '654321' },
  })
  assert.equal(r.res.status, 400)
  assert.equal(r.data.error, 'wrong_current_pin')

  r = await request('/api/admin/pin', {
    method: 'POST',
    cookie: cookieA,
    body: { currentPin: '201205', newPin: '12345' },
  })
  assert.equal(r.res.status, 400)
  assert.equal(r.data.error, 'invalid_pin_format')

  r = await request('/api/admin/pin', {
    method: 'POST',
    cookie: cookieA,
    body: { currentPin: '201205', newPin: '654321' },
  })
  assert.equal(r.res.status, 200)
  const newSetCookie = r.res.headers.getSetCookie?.()[0] || r.res.headers.get('set-cookie')
  const newCookie = newSetCookie.split(';')[0]

  assert.equal((await request('/api/admin/board', { cookie: cookieA })).res.status, 401)
  assert.equal((await request('/api/admin/board', { cookie: cookieB })).res.status, 401)
  assert.equal((await request('/api/admin/board', { cookie: newCookie })).res.status, 200)

  r = await request('/api/login', {
    method: 'POST',
    body: { pin: '201205' },
    ip: '10.0.0.7',
  })
  assert.equal(r.res.status, 401)

  r = await request('/api/login', {
    method: 'POST',
    body: { pin: '654321' },
    ip: '10.0.0.8',
  })
  assert.equal(r.res.status, 200)
})

test('login is rate limited per IP and recovers after the block', async () => {
  const ip = '10.9.9.9'
  for (let i = 0; i < 8; i++) {
    const r = await request('/api/login', {
      method: 'POST',
      body: { pin: '000000' },
      ip,
    })
    assert.equal(r.res.status, 401)
  }

  let r = await request('/api/login', {
    method: 'POST',
    body: { pin: '000000' },
    ip,
  })
  assert.equal(r.res.status, 429)
  assert.equal(r.data.error, 'too_many_attempts')
  assert.ok(Number(r.res.headers.get('retry-after')) > 0)

  r = await request('/api/login', {
    method: 'POST',
    body: { pin: '201205' },
    ip,
  })
  assert.equal(r.res.status, 429)

  const other = await login('201205', '10.9.9.10')
  assert.ok(other)

  clock += 16 * 60 * 1000
  r = await request('/api/login', {
    method: 'POST',
    body: { pin: '201205' },
    ip,
  })
  assert.equal(r.res.status, 200)
})

test('cross-origin writes are rejected and plain HTTP is redirected to HTTPS', async () => {
  let r = await request('/api/login', {
    method: 'POST',
    body: { pin: '201205' },
    ip: '10.0.0.9',
    headers: { origin: 'https://evil.example' },
  })
  assert.equal(r.res.status, 403)
  assert.equal(r.data.error, 'bad_origin')

  r = await request('/api/login', {
    method: 'POST',
    body: { pin: '201205' },
    ip: '10.0.0.10',
    headers: { origin: baseUrl },
  })
  assert.equal(r.res.status, 200)

  r = await request('/', {
    redirect: 'manual',
    headers: { 'x-forwarded-proto': 'http', 'x-forwarded-host': 'bingo.navaratne.uk' },
  })
  assert.equal(r.res.status, 308)
  assert.equal(r.res.headers.get('location'), 'https://bingo.navaratne.uk/')

  r = await request('/healthz', {
    redirect: 'manual',
    headers: { 'x-forwarded-proto': 'http', 'x-forwarded-host': 'bingo.navaratne.uk' },
  })
  assert.equal(r.res.status, 200)
})

test('slack webhook setting is admin-only and tracking events fire', async () => {
  events.length = 0
  await request('/', { headers: { 'user-agent': 'Mozilla/5.0' } })
  assert.ok(events.some((event) => event.text.includes('opened jacob bingo')))

  events.length = 0
  await request('/', { headers: { 'user-agent': 'Slackbot-LinkExpanding 1.0' } })
  assert.equal(events.length, 0)

  events.length = 0
  const cookie = await login('201205', '10.0.0.11')
  assert.ok(events.some((event) => event.text.includes('owner signed in')))

  events.length = 0
  let r = await request('/api/login', {
    method: 'POST',
    body: { pin: '000000' },
    ip: '10.0.0.12',
  })
  assert.equal(r.res.status, 401)
  assert.ok(events.some((event) => event.text.includes('failed owner login attempt')))

  let admin = await request('/api/admin/board', { cookie })
  assert.equal(admin.data.slackWebhookUrl, '')
  let pub = await request('/api/board')
  assert.ok(!('slackWebhookUrl' in pub.data))
  assert.ok(!pub.text.includes('hooks.slack.com'))

  r = await request('/api/admin/slack', {
    method: 'POST',
    cookie,
    body: { webhookUrl: ['http:', '', 'hooks.slack.com', 'services', 'T1', 'B2', 'abc'].join('/') },
  })
  assert.equal(r.res.status, 400)
  assert.equal(r.data.error, 'invalid_webhook_url')

  r = await request('/api/admin/slack', {
    method: 'POST',
    cookie,
    body: {
      webhookUrl: ['https:', '', 'hooks.slack.com.evil.example', 'services', 'T1', 'B2', 'abc'].join('/'),
    },
  })
  assert.equal(r.res.status, 400)
  assert.equal(r.data.error, 'invalid_webhook_url')

  const hook = ['https:', '', 'hooks.slack.com', 'services', 'T12345678', 'B12345678', 'abcdefghijklmnopqrstuvwx'].join('/')
  r = await request('/api/admin/slack', {
    method: 'POST',
    cookie,
    body: { webhookUrl: hook },
  })
  assert.equal(r.res.status, 200)
  assert.equal(r.data.slackWebhookUrl, hook)

  pub = await request('/api/board')
  assert.ok(!pub.text.includes('hooks.slack.com'))
  assert.ok(!('slackWebhookUrl' in pub.data))

  r = await request('/api/admin/slack/test', {
    method: 'POST',
    cookie,
    body: { webhookUrl: hook },
  })
  assert.equal(r.res.status, 200)
  assert.equal(testSends.length, 1)
  assert.equal(testSends[0].url, hook)

  r = await request('/api/admin/slack/test', {
    method: 'POST',
    cookie,
    body: {},
  })
  assert.equal(r.res.status, 200)
  assert.equal(testSends.length, 2)

  testShouldFail = true
  r = await request('/api/admin/slack/test', {
    method: 'POST',
    cookie,
    body: { webhookUrl: hook },
  })
  assert.equal(r.res.status, 502)
  assert.equal(r.data.error, 'webhook_failed')
  testShouldFail = false

  events.length = 0
  r = await request('/api/admin/squares/0', {
    method: 'POST',
    cookie,
    body: { resolution: 'Updated goal' },
  })
  assert.equal(r.res.status, 200)
  assert.ok(
    events.some(
      (event) => event.text.includes('resolution updated') && event.text.includes('Updated goal'),
    ),
  )

  events.length = 0
  for (let id = 0; id <= 3; id++) {
    r = await request(`/api/admin/squares/${id}`, {
      method: 'POST',
      cookie,
      body: { completed: true },
    })
    assert.equal(r.res.status, 200)
  }
  assert.ok(events.some((event) => event.text.includes('crossed off')))
  assert.ok(events.some((event) => event.text.includes('first bingo line!')))

  events.length = 0
  r = await request('/api/admin/squares/5', {
    method: 'POST',
    cookie,
    body: { publicVisible: false },
  })
  assert.equal(r.res.status, 200)
  assert.ok(events.some((event) => event.text.includes('hidden from public')))

  events.length = 0
  r = await request('/api/admin/board-public', {
    method: 'POST',
    cookie,
    body: { publicEnabled: false },
  })
  assert.equal(r.res.status, 200)
  assert.ok(events.some((event) => event.text.includes('public board turned off')))
  r = await request('/api/admin/board-public', {
    method: 'POST',
    cookie,
    body: { publicEnabled: true },
  })
  assert.equal(r.res.status, 200)
  assert.ok(events.some((event) => event.text.includes('public board turned on')))

  events.length = 0
  r = await request('/api/admin/setup/lock', { method: 'POST', cookie })
  assert.equal(r.res.status, 200)
  assert.ok(events.some((event) => event.text.includes('resolutions locked in')))

  events.length = 0
  r = await request('/api/admin/edit-window/request', { method: 'POST', cookie })
  assert.equal(r.res.status, 200)
  assert.ok(events.some((event) => event.text.includes('1-hour edit wait started')))

  events.length = 0
  r = await request('/api/logout', { method: 'POST', cookie })
  assert.equal(r.res.status, 200)
  assert.ok(events.some((event) => event.text.includes('owner signed out')))

  const cookie2 = await login('201205', '10.0.0.13')
  events.length = 0
  r = await request('/api/admin/pin', {
    method: 'POST',
    cookie: cookie2,
    body: { currentPin: '201205', newPin: '654321' },
  })
  assert.equal(r.res.status, 200)
  assert.ok(events.some((event) => event.text.includes('owner PIN changed')))

  const cookie3 = await login('654321', '10.0.0.14')
  r = await request('/api/admin/slack', {
    method: 'POST',
    cookie: cookie3,
    body: { webhookUrl: '' },
  })
  assert.equal(r.res.status, 200)
  assert.equal(r.data.slackWebhookUrl, '')
})

test('migrating an existing 5x5 board to 4x4 preserves all custom resolutions', async () => {
  await resetDatabase(pool)
  const client = await pool.connect()
  try {
    await client.query(`
      CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)
    await client.query(`
      CREATE TABLE squares (
        id INTEGER PRIMARY KEY,
        row INTEGER NOT NULL CHECK (row BETWEEN 0 AND 4),
        col INTEGER NOT NULL CHECK (col BETWEEN 0 AND 4),
        resolution TEXT NOT NULL DEFAULT '',
        public_visible BOOLEAN NOT NULL DEFAULT TRUE,
        completed BOOLEAN NOT NULL DEFAULT FALSE,
        completed_at TIMESTAMPTZ,
        UNIQUE (row, col)
      )
    `)
    await client.query(`
      CREATE TABLE sessions (
        token_hash TEXT PRIMARY KEY,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        expires_at TIMESTAMPTZ NOT NULL
      )
    `)
    await client.query(
      `INSERT INTO settings (key, value) VALUES
        ('public_enabled', $1::jsonb),
        ('edit_cycle', $2::jsonb)`,
      [JSON.stringify(false), JSON.stringify({ setupComplete: false, requestedAt: null })],
    )
    for (let id = 0; id < 25; id++) {
      const row = Math.floor(id / 5)
      const col = id % 5
      let resolution = '🏃 filler one'
      let publicVisible = true
      let completed = false
      if (id === 12) {
        resolution = ''
        completed = true
      } else if (id < 10) {
        resolution = `custom ${id}`
        publicVisible = id !== 3 && id !== 9
      }
      await client.query(
        `INSERT INTO squares (id, row, col, resolution, public_visible, completed)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [id, row, col, resolution, publicVisible, completed],
      )
    }
  } finally {
    client.release()
  }

  await migrate(pool)
  const { rows } = await pool.query(
    'SELECT id, row, col, resolution, public_visible, completed FROM squares ORDER BY id',
  )
  assert.equal(rows.length, 16)
  for (let id = 0; id < 10; id++) {
    assert.equal(rows[id].resolution, `custom ${id}`)
    assert.equal(rows[id].row, Math.floor(id / 4))
    assert.equal(rows[id].col, id % 4)
  }
  assert.equal(rows[3].public_visible, false)
  assert.equal(rows[9].public_visible, false)
  for (let id = 10; id < 16; id++) {
    assert.equal(rows[id].resolution, '🏃 filler one')
  }
  const gridSize = await pool.query("SELECT value FROM settings WHERE key = 'grid_size'")
  assert.equal(gridSize.rows[0].value, 4)
  const pubEnabled = await pool.query("SELECT value FROM settings WHERE key = 'public_enabled'")
  assert.equal(pubEnabled.rows[0].value, false)
  const cycle = await pool.query("SELECT value FROM settings WHERE key = 'edit_cycle'")
  assert.equal(cycle.rows[0].value.setupComplete, false)
})
