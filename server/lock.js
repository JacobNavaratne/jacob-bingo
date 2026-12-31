import { COOLDOWN_MS, EDIT_WINDOW_MS, REQUEST_WAIT_MS } from './config.js'

/**
 * Resolution editing cycle:
 *   setup (editable until locked in)
 *   locked (ready) --request--> waiting 1h --> open 3h --> cooldown 2h --> locked (ready)
 *
 * `cycle` is `{ setupComplete: boolean, requestedAt: number | null }` (epoch ms, UTC).
 * Everything is derived from the server clock so time zones and device clock skew cannot break it.
 */
export function computeLock(cycle, now) {
  const durations = {
    waitMs: REQUEST_WAIT_MS,
    editMs: EDIT_WINDOW_MS,
    cooldownMs: COOLDOWN_MS,
  }

  if (cycle && cycle.setupComplete === false) {
    return {
      phase: 'setup',
      setupComplete: false,
      canRequest: false,
      canEdit: true,
      requestedAt: null,
      windowStartAt: null,
      windowEndAt: null,
      cooldownEndAt: null,
      nextChangeAt: null,
      remainingMs: 0,
      durations,
    }
  }

  const requestedAt =
    cycle && Number.isFinite(Number(cycle.requestedAt)) && cycle.requestedAt !== null
      ? Number(cycle.requestedAt)
      : null

  if (requestedAt === null) {
    return {
      phase: 'locked',
      setupComplete: true,
      canRequest: true,
      canEdit: false,
      requestedAt: null,
      windowStartAt: null,
      windowEndAt: null,
      cooldownEndAt: null,
      nextChangeAt: null,
      remainingMs: 0,
      durations,
    }
  }

  const windowStartAt = requestedAt + REQUEST_WAIT_MS
  const windowEndAt = windowStartAt + EDIT_WINDOW_MS
  const cooldownEndAt = windowEndAt + COOLDOWN_MS
  const base = {
    setupComplete: true,
    requestedAt,
    windowStartAt,
    windowEndAt,
    cooldownEndAt,
    durations,
  }

  if (now < windowStartAt) {
    return {
      ...base,
      phase: 'waiting',
      canRequest: false,
      canEdit: false,
      nextChangeAt: windowStartAt,
      remainingMs: windowStartAt - now,
    }
  }

  if (now < windowEndAt) {
    return {
      ...base,
      phase: 'open',
      canRequest: false,
      canEdit: true,
      nextChangeAt: windowEndAt,
      remainingMs: windowEndAt - now,
    }
  }

  if (now < cooldownEndAt) {
    return {
      ...base,
      phase: 'cooldown',
      canRequest: false,
      canEdit: false,
      nextChangeAt: cooldownEndAt,
      remainingMs: cooldownEndAt - now,
    }
  }

  return {
    ...base,
    phase: 'locked',
    canRequest: true,
    canEdit: false,
    requestedAt: null,
    windowStartAt: null,
    windowEndAt: null,
    cooldownEndAt: null,
    nextChangeAt: null,
    remainingMs: 0,
  }
}
