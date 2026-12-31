import { COOLDOWN_MS, EDIT_WINDOW_MS, REQUEST_WAIT_MS } from './config.js'

/**
 * Resolution editing cycle:
 *   locked (ready) --request--> waiting 1h --> open 3h --> cooldown 2h --> locked (ready)
 *
 * `cycle` is `{ requestedAt: number | null }` (epoch ms, UTC). Everything is derived
 * from the server clock so time zones and device clock skew cannot break it.
 */
export function computeLock(cycle, now) {
  const requestedAt =
    cycle && Number.isFinite(Number(cycle.requestedAt)) && cycle.requestedAt !== null
      ? Number(cycle.requestedAt)
      : null

  if (requestedAt === null) {
    return {
      phase: 'locked',
      canRequest: true,
      canEdit: false,
      requestedAt: null,
      windowStartAt: null,
      windowEndAt: null,
      cooldownEndAt: null,
      nextChangeAt: null,
      remainingMs: 0,
      durations: {
        waitMs: REQUEST_WAIT_MS,
        editMs: EDIT_WINDOW_MS,
        cooldownMs: COOLDOWN_MS,
      },
    }
  }

  const windowStartAt = requestedAt + REQUEST_WAIT_MS
  const windowEndAt = windowStartAt + EDIT_WINDOW_MS
  const cooldownEndAt = windowEndAt + COOLDOWN_MS
  const base = {
    requestedAt,
    windowStartAt,
    windowEndAt,
    cooldownEndAt,
    durations: {
      waitMs: REQUEST_WAIT_MS,
      editMs: EDIT_WINDOW_MS,
      cooldownMs: COOLDOWN_MS,
    },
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
