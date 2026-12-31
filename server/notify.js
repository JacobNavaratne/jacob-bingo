const WEBHOOK_PATH =
  /^\/services\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$|^\/triggers\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)+$/

export function validateSlackWebhookUrl(raw) {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 500) return null
  let url
  try {
    url = new URL(trimmed)
  } catch {
    return null
  }
  if (url.protocol !== 'https:') return null
  if (url.hostname !== 'hooks.slack.com') return null
  if (url.port || url.username || url.password || url.search || url.hash) return null
  if (!WEBHOOK_PATH.test(url.pathname)) return null
  return url.href
}

export function escapeSlackText(text) {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

export function isBotUserAgent(userAgent) {
  return /bot|crawl|spider|slurp|curl|wget|python|node|headless|preview|facebookexternalhit|slackbot|discordbot|telegrambot|whatsapp|embedly|pinterest/i.test(
    String(userAgent || ''),
  )
}

export function createNotifier({ pool, logger = console, fetchImpl = globalThis.fetch } = {}) {
  const minGapMs = 1100
  const queue = []
  const recent = new Map()
  let flushing = false

  async function getWebhookUrl() {
    const { rows } = await pool.query(
      "SELECT value FROM settings WHERE key = 'slack_webhook_url'",
    )
    const value = rows[0]?.value
    return typeof value === 'string' ? value : ''
  }

  async function post(url, text) {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(6000),
    })
    if (!res.ok) throw new Error(`slack webhook returned ${res.status}`)
  }

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

  async function flush() {
    if (flushing) return
    flushing = true
    try {
      while (queue.length) {
        const text = queue.shift()
        try {
          const url = await getWebhookUrl()
          if (url) await post(url, text)
        } catch (error) {
          logger.warn?.(`[bingo] slack notification failed: ${error.message}`)
        }
        if (queue.length) await sleep(minGapMs)
      }
    } finally {
      flushing = false
      if (queue.length) void flush()
    }
  }

  function notify({ text, throttleKey = null, throttleMs = 0 }) {
    if (!text) return
    if (throttleKey && throttleMs > 0) {
      const t = Date.now()
      const last = recent.get(throttleKey)
      if (last !== undefined && t - last < throttleMs) return
      recent.set(throttleKey, t)
      if (recent.size > 1000) {
        for (const [key, at] of recent) {
          if (t - at > 10 * 60 * 1000) recent.delete(key)
        }
      }
    }
    if (queue.length >= 50) queue.shift()
    queue.push(text)
    void flush()
  }

  async function sendTest(url, text = '✅ jacob bingo Slack tracking is working.') {
    const valid = validateSlackWebhookUrl(url)
    if (!valid) throw new Error('invalid webhook url')
    await post(valid, text)
  }

  return { notify, sendTest }
}
