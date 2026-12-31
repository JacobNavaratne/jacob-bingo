import { FREE_ID, SIZE } from './config.js'

/** All 12 winning lines: 5 rows, 5 columns, 2 diagonals. */
export const LINES = (() => {
  const lines = []
  for (let r = 0; r < SIZE; r++) {
    lines.push(Array.from({ length: SIZE }, (_, c) => r * SIZE + c))
  }
  for (let c = 0; c < SIZE; c++) {
    lines.push(Array.from({ length: SIZE }, (_, r) => r * SIZE + c))
  }
  lines.push(Array.from({ length: SIZE }, (_, i) => i * SIZE + i))
  lines.push(Array.from({ length: SIZE }, (_, i) => i * SIZE + (SIZE - 1 - i)))
  return lines
})()

/**
 * Count fully completed lines from a map or array of squares with
 * `{ id, completed }`.
 */
export function countLines(squares) {
  const completed = new Set()
  for (const square of squares) {
    if (square.id === FREE_ID || square.completed) completed.add(square.id)
  }
  const winning = LINES.filter((line) => line.every((id) => completed.has(id)))
  return {
    count: winning.length,
    total: LINES.length,
    completeCells: [...new Set(winning.flat())].sort((a, b) => a - b),
  }
}

/** Square as sent to the public page. Never includes a hidden resolution. */
export function toPublicSquare(square) {
  const isFree = square.id === FREE_ID
  const visible = isFree || square.publicVisible
  return {
    id: square.id,
    row: square.row,
    col: square.col,
    isFree,
    hidden: !visible,
    resolution: visible && !isFree ? square.resolution : null,
    completed: isFree ? true : square.completed,
  }
}

export function toAdminSquare(square) {
  const isFree = square.id === FREE_ID
  return {
    id: square.id,
    row: square.row,
    col: square.col,
    isFree,
    resolution: isFree ? '' : square.resolution,
    publicVisible: isFree ? true : square.publicVisible,
    completed: isFree ? true : square.completed,
  }
}
