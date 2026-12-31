import crypto from 'node:crypto'
import { promisify } from 'node:util'
import { PIN_LENGTH, SESSION_COOKIE } from './config.js'

const scrypt = promisify(crypto.scrypt)
const KEY_LENGTH = 64

export function isValidPin(pin) {
  return typeof pin === 'string' && new RegExp(`^\\d{${PIN_LENGTH}}$`).test(pin)
}

export async function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex')
  const derived = await scrypt(pin, salt, KEY_LENGTH)
  return { salt, hash: derived.toString('hex') }
}

export async function verifyPin(pin, stored) {
  if (!stored || typeof stored.salt !== 'string' || typeof stored.hash !== 'string') return false
  if (typeof pin !== 'string') return false
  const expected = Buffer.from(stored.hash, 'hex')
  if (!expected.length) return false
  const actual = await scrypt(pin, stored.salt, KEY_LENGTH)
  if (actual.length !== expected.length) return false
  return crypto.timingSafeEqual(actual, expected)
}

export function newSessionToken() {
  return crypto.randomBytes(32).toString('base64url')
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex')
}

export function parseCookies(header) {
  const out = {}
  if (!header || typeof header !== 'string') return out
  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index < 0) continue
    const key = part.slice(0, index).trim()
    const raw = part.slice(index + 1).trim()
    if (!key) continue
    try {
      out[key] = decodeURIComponent(raw)
    } catch {
      out[key] = raw
    }
  }
  return out
}

export function readSessionToken(req) {
  const cookies = parseCookies(req.headers.cookie || '')
  return cookies[SESSION_COOKIE] || null
}

function isSecureRequest(req) {
  if (process.env.NODE_ENV === 'production') return true
  if (req.secure) return true
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim()
  return proto === 'https'
}

export function setSessionCookie(req, res, token, maxAgeMs) {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.floor(maxAgeMs / 1000)}`,
  ]
  if (isSecureRequest(req)) parts.push('Secure')
  res.setHeader('Set-Cookie', parts.join('; '))
}

export function clearSessionCookie(req, res) {
  const parts = [
    `${SESSION_COOKIE}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ]
  if (isSecureRequest(req)) parts.push('Secure')
  res.setHeader('Set-Cookie', parts.join('; '))
}
