export const SIZE = 4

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

let serverOffset = 0

export function setServerNow(isoString) {
  const serverMs = new Date(isoString).getTime()
  if (Number.isFinite(serverMs)) serverOffset = serverMs - Date.now()
}

export function serverNow() {
  return Date.now() + serverOffset
}

export function prefersReducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export async function api(path, { method = 'GET', body } = {}) {
  const headers = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  let data = null
  try {
    data = await res.json()
  } catch {
    data = null
  }
  if (!res.ok) {
    const error = new Error(data?.error || `HTTP ${res.status}`)
    error.status = res.status
    error.code = data?.error || null
    error.data = data
    throw error
  }
  return data
}

export function toast(message, type = 'info') {
  let stack = document.querySelector('.toast-stack')
  if (!stack) {
    stack = document.createElement('div')
    stack.className = 'toast-stack'
    stack.setAttribute('role', 'status')
    stack.setAttribute('aria-live', 'polite')
    document.body.appendChild(stack)
  }
  const item = document.createElement('div')
  item.className = `toast${type === 'error' ? ' is-error' : type === 'success' ? ' is-success' : ''}`
  item.textContent = message
  stack.appendChild(item)
  window.setTimeout(() => {
    item.classList.add('is-leaving')
    window.setTimeout(() => item.remove(), 230)
  }, 3200)
}

export function formatDuration(ms) {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  const pad = (n) => String(n).padStart(2, '0')
  if (hours > 0) return `${hours}:${pad(minutes)}:${pad(seconds)}`
  return `${minutes}:${pad(seconds)}`
}

export function formatUK(ms) {
  if (!Number.isFinite(ms)) return ''
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/London',
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZoneName: 'short',
    }).format(new Date(ms))
  } catch {
    return new Date(ms).toISOString()
  }
}

const segmenter =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null

export function splitResolution(resolution) {
  const str = String(resolution ?? '').trim()
  if (!str) return { emoji: '', text: '' }
  let first = str[0]
  let rest = str.slice(1)
  if (segmenter) {
    const iterator = segmenter.segment(str)[Symbol.iterator]()
    const step = iterator.next()
    if (!step.done && step.value?.segment) {
      first = step.value.segment
      rest = str.slice(first.length)
    }
  }
  const isWord = /[\p{L}\p{N}]/u.test(first)
  if (!isWord && first.trim()) {
    return { emoji: first, text: rest.trim() }
  }
  return { emoji: '', text: str }
}

export function computeLineInfo(squares) {
  const completed = new Set()
  for (const square of squares || []) {
    if (square.completed) completed.add(square.id)
  }
  const winning = LINES.filter((line) => line.every((id) => completed.has(id)))
  return {
    count: winning.length,
    completeCells: new Set(winning.flat()),
  }
}

export function setupDialogBackdrop(dialog) {
  if (!dialog) return
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close()
  })
}

export function safeNext(next) {
  if (typeof next !== 'string') return '/admin'
  if (!next.startsWith('/') || next.startsWith('//')) return '/admin'
  if (next.includes('\\') || /[\u0000-\u001f]/.test(next)) return '/admin'
  if (next.startsWith('/login') || next.startsWith('/api')) return '/admin'
  return next
}
