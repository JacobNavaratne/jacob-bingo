import { computeLineInfo, prefersReducedMotion, splitResolution } from './common.js'

const SVG_NS = 'http://www.w3.org/2000/svg'

function makeCross() {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('class', 'cross')
  svg.setAttribute('viewBox', '0 0 100 100')
  svg.setAttribute('preserveAspectRatio', 'none')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  for (const [x1, y1, x2, y2] of [
    [10, 10, 90, 90],
    [90, 10, 10, 90],
  ]) {
    const line = document.createElementNS(SVG_NS, 'line')
    line.setAttribute('x1', String(x1))
    line.setAttribute('y1', String(y1))
    line.setAttribute('x2', String(x2))
    line.setAttribute('y2', String(y2))
    svg.appendChild(line)
  }
  return svg
}

function span(className, text = '') {
  const node = document.createElement('span')
  node.className = className
  node.textContent = text
  return node
}

function makeBigTile(id, variant, delayIndex) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = variant
  button.dataset.id = String(id)
  button.style.setProperty('--i', String(delayIndex))
  const emoji = span('tile-emoji')
  const text = span('tile-text')
  const flag = span('tile-flag', 'hidden')
  flag.hidden = true
  button.append(emoji, text, flag, makeCross())
  return button
}

function makeMiniTile(id) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'mini-tile'
  button.dataset.id = String(id)
  button.style.setProperty('--i', String(id))
  const glyph = span('mini-glyph')
  button.append(glyph, makeCross())
  return button
}

function isHidden(square) {
  if (square.isFree) return false
  if (typeof square.hidden === 'boolean') return square.hidden
  return square.publicVisible === false
}

function squareLabel(square) {
  const where = `row ${square.row + 1}, column ${square.col + 1}`
  if (square.isFree) return `Free space at ${where}, already crossed off`
  const done = Boolean(square.completed)
  const hidden = isHidden(square)
  if (hidden && !square.resolution) {
    return `Private square at ${where}, ${done ? 'crossed off' : 'not crossed off'}`
  }
  return `${square.resolution}, ${where}, ${done ? 'crossed off' : 'not crossed off'}`
}

export function createBoardView({ mode = 'public', onTileClick } = {}) {
  const desktopGrid = document.getElementById('desktop-grid')
  const miniGrid = document.getElementById('mini-grid')
  const rowDeck = document.getElementById('row-deck')
  const rowPills = document.getElementById('row-pills')
  const deckDots = document.getElementById('deck-dots')
  const deckPrev = document.getElementById('deck-prev')
  const deckNext = document.getElementById('deck-next')
  const lineCounter = document.getElementById('line-counter')
  const lineCount = document.getElementById('line-count')
  const lineWord = document.getElementById('line-word')
  const boardRegion = document.getElementById('board-region')
  const lockedPanel = document.getElementById('locked-panel')
  const loading = document.getElementById('loading')

  const state = {
    board: null,
    byId: new Map(),
    built: false,
    prevLines: null,
    activeRow: 0,
    desktopTiles: new Map(),
    miniTiles: new Map(),
    rowCards: new Map(),
    pills: [],
    dots: [],
  }

  function build() {
    if (state.built) return
    if (desktopGrid) {
      for (let id = 0; id < 25; id++) {
        const tile = makeBigTile(id, 'tile', id)
        state.desktopTiles.set(id, tile)
        desktopGrid.appendChild(tile)
      }
    }
    if (miniGrid) {
      for (let id = 0; id < 25; id++) {
        const tile = makeMiniTile(id)
        state.miniTiles.set(id, tile)
        miniGrid.appendChild(tile)
      }
    }
    if (rowDeck) {
      for (let row = 0; row < 5; row++) {
        const slide = document.createElement('section')
        slide.className = 'row-slide'
        slide.dataset.row = String(row)
        const cards = document.createElement('div')
        cards.className = 'row-cards'
        for (let col = 0; col < 5; col++) {
          const id = row * 5 + col
          const card = makeBigTile(id, 'row-card', col)
          state.rowCards.set(id, card)
          cards.appendChild(card)
        }
        slide.appendChild(cards)
        rowDeck.appendChild(slide)
      }
    }
    if (rowPills) {
      for (let row = 0; row < 5; row++) {
        const pill = document.createElement('button')
        pill.type = 'button'
        pill.className = 'row-pill'
        pill.textContent = String(row + 1)
        pill.dataset.row = String(row)
        pill.setAttribute('aria-label', `Show row ${row + 1}`)
        pill.setAttribute('aria-pressed', row === 0 ? 'true' : 'false')
        pill.addEventListener('click', () => setActiveRow(row))
        rowPills.appendChild(pill)
        state.pills.push(pill)
      }
    }
    if (deckDots) {
      for (let row = 0; row < 5; row++) {
        const dot = document.createElement('span')
        dot.className = 'deck-dot'
        deckDots.appendChild(dot)
        state.dots.push(dot)
      }
    }
    state.built = true
  }

  function paintBig(element, square) {
    const isFree = Boolean(square.isFree)
    const done = Boolean(square.completed || isFree)
    const hidden = isHidden(square)
    const emoji = element.querySelector('.tile-emoji')
    const text = element.querySelector('.tile-text')
    const flag = element.querySelector('.tile-flag')

    element.classList.toggle('is-free', isFree)
    element.classList.toggle('is-done', done)
    element.classList.toggle('is-hidden', hidden)
    element.setAttribute('aria-label', squareLabel(square))

    if (isFree) {
      emoji.hidden = true
      emoji.textContent = ''
      text.hidden = true
      text.textContent = ''
    } else if (hidden && !square.resolution) {
      emoji.hidden = false
      emoji.textContent = '🔒'
      text.hidden = false
      text.textContent = 'private square'
    } else {
      const parts = splitResolution(square.resolution)
      emoji.textContent = parts.emoji
      emoji.hidden = !parts.emoji
      text.textContent = parts.text
      text.hidden = !parts.text
    }

    if (flag) flag.hidden = !(mode === 'admin' && hidden && !isFree)
  }

  function paintMini(element, square) {
    const isFree = Boolean(square.isFree)
    const done = Boolean(square.completed || isFree)
    const hidden = isHidden(square)
    const glyph = element.querySelector('.mini-glyph')

    element.classList.toggle('is-free', isFree)
    element.classList.toggle('is-done', done)
    element.classList.toggle('is-hidden', hidden)
    element.setAttribute('aria-label', squareLabel(square))

    if (isFree) {
      glyph.textContent = ''
    } else if (hidden && !square.resolution) {
      glyph.textContent = '🔒'
    } else {
      const parts = splitResolution(square.resolution)
      glyph.textContent = parts.emoji || '•'
    }
  }

  function paintCounter(count) {
    if (!lineCounter || !lineCount || !lineWord) return
    if (!count) {
      lineCounter.hidden = true
      lineCounter.classList.remove('is-celebrate')
      state.prevLines = 0
      return
    }
    const previous = state.prevLines
    lineCount.textContent = String(count)
    lineWord.textContent = count === 1 ? 'line' : 'lines'
    lineCounter.hidden = false
    if (previous === null || count > previous) {
      lineCounter.classList.remove('is-celebrate')
      void lineCounter.offsetWidth
      lineCounter.classList.add('is-celebrate')
    }
    state.prevLines = count
  }

  function updateRowHighlight() {
    const row = state.activeRow
    for (const pill of state.pills) {
      pill.setAttribute('aria-pressed', Number(pill.dataset.row) === row ? 'true' : 'false')
    }
    state.dots.forEach((dot, index) => {
      dot.classList.toggle('is-active', index === row)
    })
    if (deckPrev) deckPrev.disabled = row <= 0
    if (deckNext) deckNext.disabled = row >= 4
    for (const [id, element] of state.miniTiles) {
      const square = state.byId.get(id)
      element.classList.toggle('in-row', Boolean(square && square.row === row))
    }
  }

  function setActiveRow(row, { scroll = true } = {}) {
    const next = Math.max(0, Math.min(4, row))
    state.activeRow = next
    updateRowHighlight()
    if (scroll && rowDeck && rowDeck.clientWidth > 0) {
      rowDeck.scrollTo({
        left: next * rowDeck.clientWidth,
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      })
    }
  }

  function handleDeckClick(event) {
    const target = event.target.closest('[data-id]')
    if (!target) return
    const id = Number(target.dataset.id)
    const square = state.byId.get(id)
    if (!square) return
    setActiveRow(square.row, { scroll: false })
    onTileClick?.(square)
  }

  function handleMiniClick(event) {
    const target = event.target.closest('[data-id]')
    if (!target) return
    const id = Number(target.dataset.id)
    const square = state.byId.get(id)
    if (!square) return
    setActiveRow(square.row)
    onTileClick?.(square)
  }

  function handleGridClick(event) {
    const target = event.target.closest('[data-id]')
    if (!target) return
    const id = Number(target.dataset.id)
    const square = state.byId.get(id)
    if (square) onTileClick?.(square)
  }

  if (desktopGrid) desktopGrid.addEventListener('click', handleGridClick)
  if (miniGrid) miniGrid.addEventListener('click', handleMiniClick)
  if (rowDeck) rowDeck.addEventListener('click', handleDeckClick)

  if (deckPrev) {
    deckPrev.addEventListener('click', () => setActiveRow(state.activeRow - 1))
  }
  if (deckNext) {
    deckNext.addEventListener('click', () => setActiveRow(state.activeRow + 1))
  }

  if (rowDeck) {
    let scrollTimer = 0
    rowDeck.addEventListener(
      'scroll',
      () => {
        window.clearTimeout(scrollTimer)
        scrollTimer = window.setTimeout(() => {
          if (!rowDeck.clientWidth) return
          const row = Math.max(
            0,
            Math.min(4, Math.round(rowDeck.scrollLeft / rowDeck.clientWidth)),
          )
          if (row !== state.activeRow) setActiveRow(row, { scroll: false })
        }, 70)
      },
      { passive: true },
    )
    window.addEventListener('resize', () => {
      if (rowDeck.clientWidth > 0) {
        rowDeck.scrollLeft = state.activeRow * rowDeck.clientWidth
      }
    })
  }

  function hideCounter() {
    if (lineCounter) {
      lineCounter.hidden = true
      lineCounter.classList.remove('is-celebrate')
    }
    state.prevLines = null
  }

  function update(board) {
    state.board = board
    state.byId = new Map((board.squares || []).map((square) => [square.id, square]))
    if (loading) loading.hidden = true

    if (mode === 'public' && !board.publicEnabled) {
      hideCounter()
      if (boardRegion) boardRegion.hidden = true
      if (lockedPanel) lockedPanel.hidden = false
      return
    }

    if (lockedPanel) lockedPanel.hidden = true
    if (boardRegion) boardRegion.hidden = false

    build()
    const info = computeLineInfo(board.squares)
    const count = board.lines?.count ?? info.count
    paintCounter(count)

    for (const [id, element] of state.desktopTiles) {
      const square = state.byId.get(id)
      if (square) paintBig(element, square)
    }
    for (const [id, element] of state.rowCards) {
      const square = state.byId.get(id)
      if (square) paintBig(element, square)
    }
    for (const [id, element] of state.miniTiles) {
      const square = state.byId.get(id)
      if (square) paintMini(element, square)
    }
    for (const map of [state.desktopTiles, state.rowCards, state.miniTiles]) {
      for (const [id, element] of map) {
        element.classList.toggle('in-line', info.completeCells.has(id))
      }
    }
    updateRowHighlight()
  }

  function showLoading(show = true) {
    if (loading) loading.hidden = !show
  }

  return { update, setActiveRow, showLoading }
}
