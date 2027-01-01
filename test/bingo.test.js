import test from 'node:test'
import assert from 'node:assert/strict'
import { LINES, countLines, toAdminSquare, toPublicSquare } from '../server/bingo.js'

function emptySquares() {
  return Array.from({ length: 16 }, (_, id) => ({
    id,
    row: Math.floor(id / 4),
    col: id % 4,
    resolution: `goal ${id}`,
    publicVisible: true,
    completed: false,
  }))
}

test('there are 10 lines on a 4x4 board: 4 rows, 4 columns and 2 diagonals', () => {
  assert.equal(LINES.length, 10)
  for (const line of LINES) assert.equal(line.length, 4)
})

test('fresh board has no bingo lines', () => {
  const lines = countLines(emptySquares())
  assert.equal(lines.count, 0)
  assert.equal(lines.total, 10)
})

test('completed rows, columns and diagonals all count', () => {
  const squares = emptySquares()
  // Top row (0,1,2,3)
  for (let id = 0; id <= 3; id++) squares[id].completed = true
  // Second column (1,5,9,13)
  for (const id of [1, 5, 9, 13]) squares[id].completed = true
  // Main diagonal (0,5,10,15)
  for (const id of [0, 5, 10, 15]) squares[id].completed = true
  // Anti diagonal (3,6,9,12)
  for (const id of [3, 6, 9, 12]) squares[id].completed = true
  const lines = countLines(squares)
  assert.equal(lines.count, 4)
  assert.ok(lines.completeCells.includes(15))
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
  assert.ok(!('isFree' in hiddenDone))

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
  assert.ok(!('isFree' in admin))
})
