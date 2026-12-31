import test from 'node:test'
import assert from 'node:assert/strict'
import { LINES, countLines, toAdminSquare, toPublicSquare } from '../server/bingo.js'
import { FREE_ID } from '../server/config.js'

function emptySquares() {
  return Array.from({ length: 25 }, (_, id) => ({
    id,
    row: Math.floor(id / 5),
    col: id % 5,
    resolution: id === FREE_ID ? '' : `goal ${id}`,
    publicVisible: true,
    completed: id === FREE_ID,
  }))
}

test('there are 12 lines: 5 rows, 5 columns and 2 diagonals', () => {
  assert.equal(LINES.length, 12)
  for (const line of LINES) assert.equal(line.length, 5)
})

test('centre free space alone is not a bingo', () => {
  const lines = countLines(emptySquares())
  assert.equal(lines.count, 0)
  assert.equal(lines.total, 12)
})

test('completed rows, columns and diagonals all count and centre is free', () => {
  const squares = emptySquares()
  // Top row (0,1,2,3,4)
  for (let id = 0; id <= 4; id++) squares[id].completed = true
  // Middle column (2,7,12,17,22) uses free centre
  for (const id of [2, 7, 17, 22]) squares[id].completed = true
  // Main diagonal (0,6,12,18,24) uses free centre
  for (const id of [6, 18, 24]) squares[id].completed = true
  const lines = countLines(squares)
  assert.equal(lines.count, 3)
  assert.ok(lines.completeCells.includes(FREE_ID))
})

test('public square strips hidden wording but keeps crossed-off state', () => {
  const hiddenDone = toPublicSquare({
    id: 0,
    row: 0,
    col: 0,
    resolution: 'secret goal',
    publicVisible: false,
    completed: true,
  })
  assert.equal(hiddenDone.hidden, true)
  assert.equal(hiddenDone.completed, true)
  assert.equal(hiddenDone.resolution, null)

  const hiddenNotDone = toPublicSquare({
    id: 1,
    row: 0,
    col: 1,
    resolution: 'another secret',
    publicVisible: false,
    completed: false,
  })
  assert.equal(hiddenNotDone.hidden, true)
  assert.equal(hiddenNotDone.completed, false)
  assert.equal(hiddenNotDone.resolution, null)

  const visible = toPublicSquare({
    id: 2,
    row: 0,
    col: 2,
    resolution: 'public goal',
    publicVisible: true,
    completed: false,
  })
  assert.equal(visible.hidden, false)
  assert.equal(visible.resolution, 'public goal')
})

test('admin square exposes full wording and public flag', () => {
  const admin = toAdminSquare({
    id: 3,
    row: 0,
    col: 3,
    resolution: 'secret goal',
    publicVisible: false,
    completed: true,
  })
  assert.equal(admin.resolution, 'secret goal')
  assert.equal(admin.publicVisible, false)
  assert.equal(admin.completed, true)
})
