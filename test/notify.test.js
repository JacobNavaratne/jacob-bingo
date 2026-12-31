import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createNotifier,
  escapeSlackText,
  isBotUserAgent,
  validateSlackWebhookUrl,
} from '../server/notify.js'

const slackUrl = (parts) => ['https:', '', ...parts].join('/')
const VALID = slackUrl(['hooks.slack.com', 'services', 'T12345678', 'B12345678', 'abcdefghijklmnopqrstuvwx'])
const SIMPLE = slackUrl(['hooks.slack.com', 'services', 'T1', 'B2', 'abc'])

test('slack webhook URL validation only accepts slack incoming webhooks', () => {
  assert.equal(validateSlackWebhookUrl(VALID), VALID)
  const trigger = slackUrl(['hooks.slack.com', 'triggers', 'T123', 'B456', 'abc'])
  assert.equal(validateSlackWebhookUrl(trigger), trigger)
  assert.equal(validateSlackWebhookUrl(['http:', '', 'hooks.slack.com', 'services', 'T1', 'B2', 'abc'].join('/')), null)
  assert.equal(validateSlackWebhookUrl(slackUrl(['hooks.slack.com.evil.example', 'services', 'T1', 'B2', 'abc'])), null)
  assert.equal(validateSlackWebhookUrl(slackUrl(['example.com', 'services', 'T1', 'B2', 'abc'])), null)
  assert.equal(validateSlackWebhookUrl(slackUrl(['hooks.slack.com', 'services', 'T1', 'B2'])), null)
  assert.equal(validateSlackWebhookUrl(`${SIMPLE}?x=1`), null)
  assert.equal(validateSlackWebhookUrl(`https://user:pass@${SIMPLE.slice('https://'.length)}`), null)
  assert.equal(validateSlackWebhookUrl(''), null)
  assert.equal(validateSlackWebhookUrl(null), null)
  assert.equal(validateSlackWebhookUrl(`${SIMPLE}\n`), SIMPLE)
})

test('slack text escaping and bot detection', () => {
  assert.equal(escapeSlackText('a < b & c > d'), 'a &lt; b &amp; c &gt; d')
  assert.equal(isBotUserAgent('Slackbot-LinkExpanding 1.0'), true)
  assert.equal(isBotUserAgent('curl/8.7.1'), true)
  assert.equal(isBotUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'), false)
})

test('notifier posts to the configured webhook and sendTest validates URLs', async () => {
  const calls = []
  const pool = {
    async query() {
      return { rows: [{ value: VALID }] }
    },
  }
  const notifier = createNotifier({
    pool,
    logger: { warn() {} },
    fetchImpl: async (url, options) => {
      calls.push({ url, body: JSON.parse(options.body) })
      return { ok: true }
    },
  })

  notifier.notify({ text: 'hello there' })
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, VALID)
  assert.equal(calls[0].body.text, 'hello there')

  await notifier.sendTest(VALID, 'test message')
  assert.equal(calls.length, 2)
  assert.equal(calls[1].body.text, 'test message')

  await assert.rejects(() => notifier.sendTest('https://example.com/nope'), /invalid webhook url/)
})
