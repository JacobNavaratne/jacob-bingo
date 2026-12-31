import { api, setServerNow, setupDialogBackdrop, splitResolution } from './common.js?v=2'
import { createBoardView } from './board-view.js?v=2'

const detailDialog = document.getElementById('tile-dialog')
const detailEmoji = document.getElementById('detail-emoji')
const detailKicker = document.getElementById('detail-kicker')
const detailText = document.getElementById('detail-text')
const detailStatus = document.getElementById('detail-status')
const detailClose = document.getElementById('detail-close')
const loading = document.getElementById('loading')
const errorPanel = document.getElementById('error-panel')
const retryBtn = document.getElementById('retry-btn')

setupDialogBackdrop(detailDialog)
detailClose?.addEventListener('click', () => detailDialog.close())

function openDetail(square) {
  const hidden = Boolean(square.hidden)
  const done = Boolean(square.completed || square.isFree)

  detailEmoji.textContent = ''
  detailText.classList.remove('is-private')
  detailStatus.className = 'status-chip'
  detailKicker.textContent = `row ${square.row + 1} · column ${square.col + 1}`

  if (square.isFree) {
    detailText.textContent = 'free space, already crossed off.'
  } else if (hidden) {
    detailText.classList.add('is-private')
    detailText.textContent = done
      ? 'this square is private, but it has been crossed off.'
      : 'this square is private.'
    if (done) detailStatus.classList.add('is-done')
    detailStatus.classList.add('is-private')
  } else {
    const parts = splitResolution(square.resolution)
    detailEmoji.textContent = parts.emoji || '✦'
    detailText.textContent = parts.text || square.resolution || ''
    if (done) detailStatus.classList.add('is-done')
  }

  detailStatus.textContent = square.isFree
    ? 'free space'
    : done
      ? 'crossed off'
      : 'not yet crossed off'

  if (typeof detailDialog.showModal === 'function') detailDialog.showModal()
  else detailDialog.setAttribute('open', '')
}

const view = createBoardView({ mode: 'public', onTileClick: openDetail })

let loadedOnce = false

async function load() {
  if (!loadedOnce) {
    loading.hidden = false
    errorPanel.hidden = true
  }
  try {
    const board = await api('/api/board')
    loadedOnce = true
    errorPanel.hidden = true
    loading.hidden = true
    setServerNow(board.serverNow)
    view.update(board)
  } catch (error) {
    console.error('[bingo] failed to load board', error)
    if (!loadedOnce) {
      loading.hidden = true
      errorPanel.hidden = false
    }
  }
}

retryBtn?.addEventListener('click', load)

load()
window.setInterval(() => {
  if (!document.hidden) load()
}, 20000)
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) load()
})
