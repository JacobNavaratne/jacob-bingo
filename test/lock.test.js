import test from 'node:test'
import assert from 'node:assert/strict'
import { COOLDOWN_MS, EDIT_WINDOW_MS, REQUEST_WAIT_MS } from '../server/config.js'
import { computeLock } from '../server/lock.js'

const T0 = Date.UTC(2027, 0, 1, 12, 0, 0)

test('fresh setup can edit immediately and cannot request a wait', () => {
  const lock = computeLock({ setupComplete: false, requestedAt: null }, T0)
  assert.equal(lock.phase, 'setup')
  assert.equal(lock.setupComplete, false)
  assert.equal(lock.canEdit, true)
  assert.equal(lock.canRequest, false)
  assert.equal(lock.nextChangeAt, null)
})

test('idle lock can request and cannot edit', () => {
  const lock = computeLock({ requestedAt: null }, T0)
  assert.equal(lock.phase, 'locked')
  assert.equal(lock.canRequest, true)
  assert.equal(lock.canEdit, false)
  assert.equal(lock.nextChangeAt, null)
})

test('request starts a one hour wait, then three hours open, then two hours cooldown, then idle', () => {
  const waiting = computeLock({ requestedAt: T0 }, T0)
  assert.equal(waiting.phase, 'waiting')
  assert.equal(waiting.canRequest, false)
  assert.equal(waiting.canEdit, false)
  assert.equal(waiting.windowStartAt, T0 + REQUEST_WAIT_MS)
  assert.equal(waiting.windowEndAt, T0 + REQUEST_WAIT_MS + EDIT_WINDOW_MS)
  assert.equal(waiting.cooldownEndAt, T0 + REQUEST_WAIT_MS + EDIT_WINDOW_MS + COOLDOWN_MS)
  assert.equal(waiting.remainingMs, REQUEST_WAIT_MS)

  const almostOpen = computeLock({ requestedAt: T0 }, T0 + REQUEST_WAIT_MS - 1)
  assert.equal(almostOpen.phase, 'waiting')

  const open = computeLock({ requestedAt: T0 }, T0 + REQUEST_WAIT_MS)
  assert.equal(open.phase, 'open')
  assert.equal(open.canEdit, true)
  assert.equal(open.canRequest, false)

  const lateOpen = computeLock(
    { requestedAt: T0 },
    T0 + REQUEST_WAIT_MS + EDIT_WINDOW_MS - 1,
  )
  assert.equal(lateOpen.phase, 'open')

  const cooldown = computeLock(
    { requestedAt: T0 },
    T0 + REQUEST_WAIT_MS + EDIT_WINDOW_MS,
  )
  assert.equal(cooldown.phase, 'cooldown')
  assert.equal(cooldown.canEdit, false)
  assert.equal(cooldown.canRequest, false)
  assert.equal(cooldown.nextChangeAt, cooldown.cooldownEndAt)

  const stillCooldown = computeLock(
    { requestedAt: T0 },
    T0 + REQUEST_WAIT_MS + EDIT_WINDOW_MS + COOLDOWN_MS - 1,
  )
  assert.equal(stillCooldown.phase, 'cooldown')

  const idleAgain = computeLock(
    { requestedAt: T0 },
    T0 + REQUEST_WAIT_MS + EDIT_WINDOW_MS + COOLDOWN_MS,
  )
  assert.equal(idleAgain.phase, 'locked')
  assert.equal(idleAgain.canRequest, true)
  assert.equal(idleAgain.requestedAt, null)
})

test('a new request after the cycle starts a fresh wait', () => {
  const T1 = T0 + REQUEST_WAIT_MS + EDIT_WINDOW_MS + COOLDOWN_MS + 5000
  const lock = computeLock({ requestedAt: T1 }, T1)
  assert.equal(lock.phase, 'waiting')
  assert.equal(lock.requestedAt, T1)
  assert.equal(lock.windowStartAt, T1 + REQUEST_WAIT_MS)
})
