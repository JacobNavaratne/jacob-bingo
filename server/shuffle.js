import crypto from 'node:crypto'

/** Fisher-Yates shuffle returning a new array. */
export function shuffleArray(items, nextInt = (max) => crypto.randomInt(max)) {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = nextInt(i + 1)
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}
