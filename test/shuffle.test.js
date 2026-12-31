import test from 'node:test'
import assert from 'node:assert/strict'
import { shuffleArray } from '../server/shuffle.js'

test('shuffleArray returns a permutation without mutating the input', () => {
  const original = [1, 2, 3, 4, 5, 6, 7, 8]
  const out = shuffleArray(original, () => 0)
  assert.deepEqual(out, [2, 3, 4, 5, 6, 7, 8, 1])
  assert.deepEqual([...out].sort((a, b) => a - b), original)
  assert.deepEqual(original, [1, 2, 3, 4, 5, 6, 7, 8])
})
