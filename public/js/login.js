import { api, formatDuration, safeNext } from './common.js?v=4'

const form = document.getElementById('pin-form')
const input = document.getElementById('pin-input')
const errorEl = document.getElementById('login-error')
const card = document.getElementById('login-card')
const keypad = document.querySelector('.keypad')

const nextUrl = safeNext(new URLSearchParams(window.location.search).get('next'))
let busy = false

function shake() {
  card.classList.remove('is-shaking')
  void card.offsetWidth
  card.classList.add('is-shaking')
}

card.addEventListener('animationend', (event) => {
  if (event.animationName === 'shake') card.classList.remove('is-shaking')
})

input.addEventListener('input', () => {
  input.value = input.value.replace(/\D/g, '').slice(0, 6)
  errorEl.textContent = ''
})

keypad?.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-key]')
  if (!button) return
  const key = button.dataset.key
  if (key === 'submit') return
  if (key === 'back') {
    input.value = input.value.slice(0, -1)
  } else if (input.value.length < 6) {
    input.value += key
  }
  errorEl.textContent = ''
  input.focus()
})

form.addEventListener('submit', async (event) => {
  event.preventDefault()
  if (busy) return
  const pin = input.value.trim()
  if (pin.length !== 6) {
    errorEl.textContent = 'enter all six digits.'
    shake()
    input.focus()
    return
  }
  busy = true
  errorEl.textContent = ''
  try {
    await api('/api/login', { method: 'POST', body: { pin } })
    window.location.assign(nextUrl)
  } catch (error) {
    busy = false
    input.value = ''
    if (error.status === 429) {
      const wait = error.data?.retryAfterMs
      errorEl.textContent = wait
        ? `too many attempts. try again in ${formatDuration(wait)}.`
        : 'too many attempts. try again later.'
    } else {
      errorEl.textContent = 'wrong pin. try again.'
    }
    shake()
    input.focus()
  }
})

input.focus()
