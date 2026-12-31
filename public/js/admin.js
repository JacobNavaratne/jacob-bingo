import {
  api,
  formatDuration,
  formatUK,
  serverNow,
  setServerNow,
  setupDialogBackdrop,
  toast,
} from './common.js?v=2'
import { createBoardView } from './board-view.js?v=2'

const loading = document.getElementById('loading')
const errorPanel = document.getElementById('error-panel')
const retryBtn = document.getElementById('retry-btn')

const lockBadge = document.getElementById('lock-badge')
const lockStatus = document.getElementById('lock-status')
const lockCountdown = document.getElementById('lock-countdown')
const lockRequest = document.getElementById('lock-request')

const publicToggle = document.getElementById('public-toggle')
const logoutBtn = document.getElementById('logout-btn')
const changePinBtn = document.getElementById('change-pin-btn')
const slackBtn = document.getElementById('slack-btn')

const slackDialog = document.getElementById('slack-dialog')
const slackForm = document.getElementById('slack-form')
const slackUrl = document.getElementById('slack-url')
const slackError = document.getElementById('slack-error')
const slackTest = document.getElementById('slack-test')
const slackSave = document.getElementById('slack-save')

const squareDialog = document.getElementById('square-dialog')
const squareForm = document.getElementById('square-form')
const squareKicker = document.getElementById('square-kicker')
const squareTitle = document.getElementById('square-title')
const squareText = document.getElementById('square-text')
const squareLockNote = document.getElementById('square-lock-note')
const squarePublic = document.getElementById('square-public')
const squareDone = document.getElementById('square-done')
const squareError = document.getElementById('square-error')
const squareSave = document.getElementById('square-save')

const pinDialog = document.getElementById('pin-dialog')
const pinForm = document.getElementById('pin-form')
const pinCurrent = document.getElementById('pin-current')
const pinNew = document.getElementById('pin-new')
const pinConfirm = document.getElementById('pin-confirm')
const pinError = document.getElementById('pin-error')
const pinSave = document.getElementById('pin-save')

let board = null
let editingId = null
let boundaryRefreshPending = false

setupDialogBackdrop(squareDialog)
setupDialogBackdrop(pinDialog)
setupDialogBackdrop(slackDialog)

document.querySelectorAll('[data-close]').forEach((button) => {
  button.addEventListener('click', () => {
    document.getElementById(button.dataset.close)?.close()
  })
})

function handleUnauthorized(error) {
  if (error?.status === 401) {
    window.location.assign('/login?next=/admin')
    return true
  }
  return false
}

function canEditNow() {
  return Boolean(board?.lock?.canEdit)
}

function paintLockCopy() {
  if (!board?.lock) return
  const lock = board.lock
  lockBadge.dataset.phase = lock.phase
  lockCountdown.hidden = true
  lockCountdown.removeAttribute('title')

  if (lock.phase === 'setup') {
    lockBadge.textContent = 'setup'
    lockStatus.textContent = 'set your resolutions, then lock them in (shuffles)'
    lockRequest.hidden = false
    lockRequest.disabled = false
    lockRequest.textContent = 'lock in resolutions'
  } else if (lock.phase === 'locked') {
    lockBadge.textContent = 'locked'
    lockStatus.textContent = 'wording locked'
    lockRequest.hidden = false
    lockRequest.disabled = false
    lockRequest.textContent = 'wait 1 hour to edit'
  } else if (lock.phase === 'waiting') {
    lockBadge.textContent = 'waiting'
    lockStatus.textContent = 'editing opens in'
    lockRequest.hidden = true
  } else if (lock.phase === 'open') {
    lockBadge.textContent = 'open'
    lockStatus.textContent = 'editing closes in'
    lockRequest.hidden = true
  } else if (lock.phase === 'cooldown') {
    lockBadge.textContent = 'locked'
    lockStatus.textContent = 'cooldown ends in'
    lockRequest.hidden = true
  }
}

function tickLock() {
  const lock = board?.lock
  if (!lock) return
  if (lock.phase === 'setup' || lock.phase === 'locked') return

  const remaining = Math.max(0, (lock.nextChangeAt || 0) - serverNow())
  lockCountdown.hidden = false
  lockCountdown.textContent = formatDuration(remaining)

  if (lock.phase === 'waiting') {
    lockCountdown.title = `opens ${formatUK(lock.windowStartAt)}, closes ${formatUK(lock.windowEndAt)} uk time`
  } else if (lock.phase === 'open') {
    lockCountdown.title = `closes ${formatUK(lock.windowEndAt)} uk time`
  } else if (lock.phase === 'cooldown') {
    lockCountdown.title = `next wait available ${formatUK(lock.cooldownEndAt)} uk time`
  }

  if (remaining <= 0 && !boundaryRefreshPending) {
    boundaryRefreshPending = true
    refresh().finally(() => {
      boundaryRefreshPending = false
    })
  }
}

function applyLockToDialog() {
  if (!board || !squareDialog.open || editingId === null) return
  const square = board.squares.find((item) => item.id === editingId)
  if (!square) return
  if (square.isFree) {
    squareText.disabled = true
    squarePublic.disabled = true
    squareDone.disabled = true
    squareSave.disabled = true
    squareLockNote.textContent = 'centre square'
    squareLockNote.classList.add('is-locked')
    return
  }

  squarePublic.disabled = false
  squareDone.disabled = false
  squareSave.disabled = false

  if (canEditNow()) {
    squareText.disabled = false
    squareLockNote.textContent = 'editing open'
    squareLockNote.classList.remove('is-locked')
  } else {
    squareText.disabled = true
    squareLockNote.textContent = 'wording locked'
    squareLockNote.classList.add('is-locked')
  }
}

function applyBoard(next) {
  const previousPhase = board?.lock?.phase || null
  board = next
  setServerNow(next.serverNow)
  loading.hidden = true
  errorPanel.hidden = true
  publicToggle.checked = next.publicEnabled
  const slackOn = Boolean(next.slackWebhookUrl)
  slackBtn.classList.toggle('is-on', slackOn)
  slackBtn.title = slackOn ? 'Slack tracking connected' : 'Slack tracking off'
  view.update(next)
  paintLockCopy()
  tickLock()
  if (squareDialog.open) applyLockToDialog()

  if (previousPhase && previousPhase !== next.lock.phase) {
    if (previousPhase === 'waiting' && next.lock.phase === 'open') {
      toast('editing open for 3 hours.', 'success')
    } else if (previousPhase === 'open' && next.lock.phase === 'cooldown') {
      toast('editing locked for 2 hours.')
    } else if (previousPhase === 'cooldown' && next.lock.phase === 'locked') {
      toast('cooldown over.')
    }
  }
}

async function refresh() {
  try {
    const next = await api('/api/admin/board')
    applyBoard(next)
    return true
  } catch (error) {
    if (handleUnauthorized(error)) return false
    console.error('[bingo] failed to load owner board', error)
    if (!board) {
      loading.hidden = true
      errorPanel.hidden = false
    }
    return false
  }
}

function openSquareDialog(square) {
  editingId = square.id
  squareKicker.textContent = `row ${square.row + 1} · column ${square.col + 1}`
  squareTitle.textContent = square.isFree ? 'free space' : `square ${square.id + 1}`
  squareText.value = square.resolution || ''
  squarePublic.checked = square.publicVisible !== false
  squareDone.checked = Boolean(square.completed || square.isFree)
  squareError.textContent = ''
  if (typeof squareDialog.showModal === 'function') squareDialog.showModal()
  else squareDialog.setAttribute('open', '')
  applyLockToDialog()
}

const view = createBoardView({ mode: 'admin', onTileClick: openSquareDialog })

squareDialog.addEventListener('close', () => {
  editingId = null
  squareError.textContent = ''
})

squareForm.addEventListener('submit', async (event) => {
  event.preventDefault()
  if (editingId === null || !board) return
  const current = board.squares.find((item) => item.id === editingId)
  if (!current || current.isFree) return

  const body = {}
  const text = squareText.value.trim()
  if (text !== current.resolution) {
    if (!text) {
      squareError.textContent = 'write a resolution first.'
      return
    }
    body.resolution = text
  }
  const isPublic = squarePublic.checked
  if (isPublic !== current.publicVisible) body.publicVisible = isPublic
  const isDone = squareDone.checked
  if (isDone !== Boolean(current.completed)) body.completed = isDone

  if (Object.keys(body).length === 0) {
    squareDialog.close()
    return
  }

  squareError.textContent = ''
  squareSave.disabled = true
  try {
    const next = await api(`/api/admin/squares/${editingId}`, {
      method: 'POST',
      body,
    })
    applyBoard(next)
    squareDialog.close()
    toast('saved.', 'success')
  } catch (error) {
    if (handleUnauthorized(error)) return
    if (error.status === 409 && error.code === 'edit_locked' && error.data?.lock) {
      board = { ...board, lock: error.data.lock }
      paintLockCopy()
      tickLock()
      applyLockToDialog()
      squareError.textContent = 'wording is locked'
    } else if (error.code === 'empty_resolution') {
      squareError.textContent = 'write a resolution first.'
    } else if (error.code === 'resolution_too_long') {
      squareError.textContent = 'too long.'
    } else {
      squareError.textContent = 'could not save.'
    }
  } finally {
    if (squareDialog.open) applyLockToDialog()
  }
})

if (lockRequest) {
  lockRequest.addEventListener('click', async () => {
    if (!board) return
    const phase = board.lock.phase
    if (phase === 'setup') {
      const ok = window.confirm(
        'Lock in and shuffle your resolutions? Changing them after this needs a 1-hour wait.',
      )
      if (!ok) return
    } else if (phase !== 'locked') {
      return
    }

    lockRequest.disabled = true
    try {
      const next = await api(
        phase === 'setup' ? '/api/admin/setup/lock' : '/api/admin/edit-window/request',
        { method: 'POST' },
      )
      applyBoard(next)
      toast(phase === 'setup' ? 'resolutions shuffled and locked in.' : '1-hour wait started.', 'success')
    } catch (error) {
      if (handleUnauthorized(error)) return
      if (error.data?.lock) {
        board = { ...board, lock: error.data.lock }
        paintLockCopy()
        tickLock()
        applyLockToDialog()
      }
      toast('not available right now.', 'error')
    } finally {
      if (!lockRequest.hidden) lockRequest.disabled = false
    }
  })
}

publicToggle.addEventListener('change', async () => {
  const value = publicToggle.checked
  publicToggle.disabled = true
  try {
    const next = await api('/api/admin/board-public', {
      method: 'POST',
      body: { publicEnabled: value },
    })
    applyBoard(next)
    toast(value ? 'public board on.' : 'public board off.', 'success')
  } catch (error) {
    if (handleUnauthorized(error)) return
    publicToggle.checked = !value
    toast('could not change public visibility.', 'error')
  } finally {
    publicToggle.disabled = false
  }
})

logoutBtn?.addEventListener('click', async () => {
  try {
    await api('/api/logout', { method: 'POST' })
  } catch {
    // clearing the cookie is best effort
  }
  window.location.assign('/')
})

changePinBtn.addEventListener('click', () => {
  pinForm.reset()
  pinError.textContent = ''
  if (typeof pinDialog.showModal === 'function') pinDialog.showModal()
  else pinDialog.setAttribute('open', '')
  window.setTimeout(() => pinCurrent.focus(), 30)
})

pinDialog.addEventListener('close', () => {
  pinForm.reset()
  pinError.textContent = ''
})

pinForm.addEventListener('submit', async (event) => {
  event.preventDefault()
  pinError.textContent = ''
  const currentPin = pinCurrent.value.trim()
  const newPin = pinNew.value.trim()
  const confirmPin = pinConfirm.value.trim()

  if (!/^\d{6}$/.test(currentPin)) {
    pinError.textContent = 'current pin must be 6 digits.'
    return
  }
  if (!/^\d{6}$/.test(newPin)) {
    pinError.textContent = 'new pin must be 6 digits.'
    return
  }
  if (newPin !== confirmPin) {
    pinError.textContent = 'new pins do not match.'
    return
  }

  pinSave.disabled = true
  try {
    await api('/api/admin/pin', {
      method: 'POST',
      body: { currentPin, newPin },
    })
    pinDialog.close()
    toast('pin updated.', 'success')
  } catch (error) {
    if (handleUnauthorized(error)) return
    if (error.code === 'wrong_current_pin') {
      pinError.textContent = 'current pin is incorrect.'
    } else if (error.code === 'invalid_pin_format') {
      pinError.textContent = 'pins must be exactly 6 digits.'
    } else {
      pinError.textContent = 'could not update the pin. try again.'
    }
  } finally {
    pinSave.disabled = false
  }
})

slackBtn.addEventListener('click', () => {
  slackUrl.value = board?.slackWebhookUrl || ''
  slackError.textContent = ''
  if (typeof slackDialog.showModal === 'function') slackDialog.showModal()
  else slackDialog.setAttribute('open', '')
  window.setTimeout(() => slackUrl.focus(), 30)
})

slackDialog.addEventListener('close', () => {
  slackError.textContent = ''
})

slackForm.addEventListener('submit', async (event) => {
  event.preventDefault()
  slackError.textContent = ''
  const webhookUrl = slackUrl.value.trim()
  slackSave.disabled = true
  try {
    const next = await api('/api/admin/slack', {
      method: 'POST',
      body: { webhookUrl },
    })
    applyBoard(next)
    slackDialog.close()
    toast(webhookUrl ? 'slack webhook saved.' : 'slack tracking off.', 'success')
  } catch (error) {
    if (handleUnauthorized(error)) return
    if (error.code === 'invalid_webhook_url') {
      slackError.textContent = 'enter a valid Slack incoming webhook URL.'
    } else {
      slackError.textContent = 'could not save that webhook.'
    }
  } finally {
    slackSave.disabled = false
  }
})

slackTest.addEventListener('click', async () => {
  slackError.textContent = ''
  const webhookUrl = slackUrl.value.trim()
  if (!webhookUrl) {
    slackError.textContent = 'paste a Slack webhook URL first.'
    return
  }
  slackTest.disabled = true
  try {
    await api('/api/admin/slack/test', {
      method: 'POST',
      body: { webhookUrl },
    })
    toast('test message sent.', 'success')
  } catch (error) {
    if (handleUnauthorized(error)) return
    if (error.code === 'invalid_webhook_url') {
      slackError.textContent = 'enter a valid Slack incoming webhook URL.'
    } else if (error.code === 'webhook_failed') {
      slackError.textContent = 'Slack did not accept that webhook.'
    } else {
      slackError.textContent = 'could not send the test.'
    }
  } finally {
    slackTest.disabled = false
  }
})

retryBtn?.addEventListener('click', refresh)

window.setInterval(tickLock, 250)
window.setInterval(() => {
  if (!document.hidden) refresh()
}, 20000)
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refresh()
})

refresh()
