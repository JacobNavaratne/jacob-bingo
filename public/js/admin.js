import {
  api,
  formatDuration,
  formatUK,
  serverNow,
  setServerNow,
  setupDialogBackdrop,
  toast,
} from './common.js'
import { createBoardView } from './board-view.js'

const loading = document.getElementById('loading')
const errorPanel = document.getElementById('error-panel')
const retryBtn = document.getElementById('retry-btn')

const lockTitle = document.getElementById('lock-title')
const lockBadge = document.getElementById('lock-badge')
const lockDesc = document.getElementById('lock-desc')
const lockCountdown = document.getElementById('lock-countdown')
const lockBar = document.getElementById('lock-bar')
const lockBarFill = document.getElementById('lock-bar-fill')
const lockWhen = document.getElementById('lock-when')
const lockRequest = document.getElementById('lock-request')

const publicToggle = document.getElementById('public-toggle')
const publicDesc = document.getElementById('public-desc')

const logoutBtn = document.getElementById('logout-btn')
const logoutBtn2 = document.getElementById('logout-btn-2')
const changePinBtn = document.getElementById('change-pin-btn')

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

function lockBounds(lock) {
  if (lock.phase === 'waiting') return { start: lock.requestedAt, end: lock.windowStartAt }
  if (lock.phase === 'open') return { start: lock.windowStartAt, end: lock.windowEndAt }
  if (lock.phase === 'cooldown') return { start: lock.windowEndAt, end: lock.cooldownEndAt }
  return null
}

function paintLockCopy() {
  if (!board?.lock) return
  const lock = board.lock
  lockBadge.dataset.phase = lock.phase

  if (lock.phase === 'locked') {
    lockTitle.textContent = 'locked'
    lockBadge.textContent = 'ready'
    lockDesc.textContent =
      'resolution editing is locked. start a 1-hour wait, then you get 3 hours to change the wording before it locks again for 2 hours.'
    lockCountdown.hidden = true
    lockBar.hidden = true
    lockWhen.textContent = 'all times europe/london'
    lockRequest.hidden = false
    lockRequest.disabled = false
    lockRequest.textContent = 'start 1-hour wait'
  } else if (lock.phase === 'waiting') {
    lockTitle.textContent = 'waiting'
    lockBadge.textContent = '1-hour wait'
    lockDesc.textContent =
      'the edit window is opening automatically. you can change resolution wording as soon as the countdown reaches zero.'
    lockRequest.hidden = true
  } else if (lock.phase === 'open') {
    lockTitle.textContent = 'editing open'
    lockBadge.textContent = 'open'
    lockDesc.textContent =
      'resolution wording is unlocked. use the window before it closes, then it locks for 2 hours.'
    lockRequest.hidden = true
  } else if (lock.phase === 'cooldown') {
    lockTitle.textContent = 'locked'
    lockBadge.textContent = '2-hour cooldown'
    lockDesc.textContent =
      'the edit window has closed. after this cooldown you can start another 1-hour wait.'
    lockRequest.hidden = true
  }
}

function tickLock() {
  const lock = board?.lock
  if (!lock) return
  if (lock.phase === 'locked') return

  const remaining = Math.max(0, (lock.nextChangeAt || 0) - serverNow())
  lockCountdown.hidden = false
  lockCountdown.textContent = formatDuration(remaining)
  lockBar.hidden = false

  const bounds = lockBounds(lock)
  let fraction = 0
  if (bounds && bounds.end > bounds.start) {
    const elapsed = Math.max(0, Math.min(bounds.end - bounds.start, serverNow() - bounds.start))
    fraction = elapsed / (bounds.end - bounds.start)
  }
  lockBarFill.style.width = `${Math.round(fraction * 1000) / 10}%`

  if (lock.phase === 'waiting') {
    lockWhen.textContent = `opens ${formatUK(lock.windowStartAt)} · closes ${formatUK(lock.windowEndAt)} · uk time`
  } else if (lock.phase === 'open') {
    lockWhen.textContent = `closes ${formatUK(lock.windowEndAt)} · uk time`
  } else if (lock.phase === 'cooldown') {
    lockWhen.textContent = `next wait available ${formatUK(lock.cooldownEndAt)} · uk time`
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
    squareLockNote.textContent = 'the centre square is always an empty, crossed-off free space.'
    squareLockNote.classList.add('is-locked')
    return
  }

  squarePublic.disabled = false
  squareDone.disabled = false
  squareSave.disabled = false

  if (canEditNow()) {
    squareText.disabled = false
    squareLockNote.textContent =
      'editing window is open. resolution wording can be changed right now.'
    squareLockNote.classList.remove('is-locked')
  } else {
    squareText.disabled = true
    squareLockNote.textContent =
      'wording is locked. you can still change public visibility and whether it is crossed off.'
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
  publicDesc.textContent = next.publicEnabled
    ? 'the public page is live and showing the grid.'
    : 'the public page is hidden right now. only you can see the board.'
  view.update(next)
  paintLockCopy()
  tickLock()
  if (squareDialog.open) applyLockToDialog()

  if (previousPhase && previousPhase !== next.lock.phase) {
    if (previousPhase === 'waiting' && next.lock.phase === 'open') {
      toast('editing is open for the next 3 hours.', 'success')
    } else if (previousPhase === 'open' && next.lock.phase === 'cooldown') {
      toast('editing is locked for a 2-hour cooldown.')
    } else if (previousPhase === 'cooldown' && next.lock.phase === 'locked') {
      toast('cooldown over. you can start another 1-hour wait.')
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
  squareKicker.textContent = square.isFree
    ? 'centre square'
    : `row ${square.row + 1} · column ${square.col + 1}`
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
    toast('square saved.', 'success')
  } catch (error) {
    if (handleUnauthorized(error)) return
    if (error.status === 409 && error.code === 'edit_locked' && error.data?.lock) {
      board = { ...board, lock: error.data.lock }
      paintLockCopy()
      tickLock()
      applyLockToDialog()
      squareError.textContent =
        'the edit window is closed, so the wording was not saved. visibility and crossed-off changes were not applied either.'
    } else if (error.code === 'empty_resolution') {
      squareError.textContent = 'write a resolution first.'
    } else if (error.code === 'resolution_too_long') {
      squareError.textContent = 'that resolution is a bit too long.'
    } else {
      squareError.textContent = 'could not save that square. try again.'
    }
  } finally {
    if (squareDialog.open) applyLockToDialog()
  }
})

if (lockRequest) {
  lockRequest.addEventListener('click', async () => {
    lockRequest.disabled = true
    try {
      const next = await api('/api/admin/edit-window/request', { method: 'POST' })
      applyBoard(next)
      toast('1-hour wait started. editing opens automatically.', 'success')
    } catch (error) {
      if (handleUnauthorized(error)) return
      if (error.data?.lock) {
        board = { ...board, lock: error.data.lock }
        paintLockCopy()
        tickLock()
        applyLockToDialog()
      }
      toast('that wait is not available right now.', 'error')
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
    toast(value ? 'public board is on.' : 'public board is hidden.', 'success')
  } catch (error) {
    if (handleUnauthorized(error)) return
    publicToggle.checked = !value
    toast('could not change public visibility.', 'error')
  } finally {
    publicToggle.disabled = false
  }
})

async function logout() {
  try {
    await api('/api/logout', { method: 'POST' })
  } catch {
    // clearing the cookie is best effort
  }
  window.location.assign('/')
}

logoutBtn?.addEventListener('click', logout)
logoutBtn2?.addEventListener('click', logout)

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
    pinError.textContent = 'the new pins do not match.'
    return
  }

  pinSave.disabled = true
  try {
    await api('/api/admin/pin', {
      method: 'POST',
      body: { currentPin, newPin },
    })
    pinDialog.close()
    toast('pin updated. every other session was signed out.', 'success')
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

retryBtn?.addEventListener('click', refresh)

window.setInterval(tickLock, 250)
window.setInterval(() => {
  if (!document.hidden) refresh()
}, 20000)
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refresh()
})

refresh()
