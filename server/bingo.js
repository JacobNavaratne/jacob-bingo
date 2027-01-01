import { SIZE } from './config.js'

/** All winning lines on a 4x4 board: 4 rows, 4 columns, 2 diagonals. */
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
 * Count fully completed lines from an array of squares with `{ id, completed }`.
 */
export function countLines(squares) {
  const completed = new Set()
  for (const square of squares) {
    if (square.completed) completed.add(square.id)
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
  const visible = Boolean(square.publicVisible)
  return {
    id: square.id,
    row: square.row,
    col: square.col,
    hidden: !visible,
    resolution: visible ? square.resolution : null,
    completed: Boolean(square.completed),
  }
}

export function toAdminSquare(square) {
  return {
    id: square.id,
    row: square.row,
    col: square.col,
    resolution: square.resolution,
    publicVisible: Boolean(square.publicVisible),
    completed: Boolean(square.completed),
  }
}
