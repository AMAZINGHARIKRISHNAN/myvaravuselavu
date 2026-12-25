// The open vault key, held in memory only — never in localStorage, session
// storage or Firestore. It is dropped after 5 minutes without use, when you
// lock the vault, and when the page closes.

export const IDLE_LOCK_MS = 5 * 60 * 1000
export const LOCK_WARNING_MS = 60 * 1000
export const REVEAL_MS = 30 * 1000
export const CLIPBOARD_CLEAR_MS = 30 * 1000

let key = null
let timer = null
let warnTimer = null
let warning = false
const warnListeners = new Set()
const setWarning = (on) => {
  if (warning === on) return
  warning = on
  warnListeners.forEach((fn) => fn(on))
}
const listeners = new Set()
const notify = () => listeners.forEach((fn) => fn(Boolean(key)))

export function openSession(cryptoKey) {
  key = cryptoKey
  touchSession()
  notify()
}

export function lockSession() {
  key = null
  if (timer) clearTimeout(timer)
  if (warnTimer) clearTimeout(warnTimer)
  timer = null
  warnTimer = null
  setWarning(false)
  notify()
}

// Any use of the vault counts as activity and restarts the 5 minutes.
export function touchSession() {
  if (!key) return
  if (timer) clearTimeout(timer)
  if (warnTimer) clearTimeout(warnTimer)
  setWarning(false)
  timer = setTimeout(lockSession, IDLE_LOCK_MS)
  warnTimer = setTimeout(() => setWarning(true), IDLE_LOCK_MS - LOCK_WARNING_MS)
}

// True for the last 60 seconds before the vault locks itself.
export const isLockWarning = () => warning
export function subscribeLockWarning(fn) {
  warnListeners.add(fn)
  return () => warnListeners.delete(fn)
}

export function sessionKey() {
  if (!key) throw new Error('The tax vault is locked.')
  touchSession()
  return key
}

export const isSessionOpen = () => Boolean(key)

export function subscribeSession(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

// Copies a value and clears it from the clipboard after 30 seconds, if the
// clipboard still holds it and the browser lets the page read it back.
export async function copyForAWhile(text, { clipboard = globalThis.navigator?.clipboard, wait = CLIPBOARD_CLEAR_MS } = {}) {
  if (!clipboard?.writeText) throw new Error('Copying is not available here.')
  await clipboard.writeText(String(text))
  touchSession()
  return new Promise((resolve) => {
    setTimeout(async () => {
      try {
        const now = clipboard.readText ? await clipboard.readText() : String(text)
        if (now === String(text)) await clipboard.writeText('')
        resolve(true)
      } catch {
        // Reading the clipboard was refused: leave it, rather than wiping
        // something else you copied since.
        resolve(false)
      }
    }, wait)
  })
}

// Only the last 4 digits, for showing a number while it is hidden.
export const lastFour = (number) => {
  const digits = String(number || '').replace(/\D/g, '')
  return digits ? digits.slice(-4) : ''
}
export const masked = (number) => (lastFour(number) ? `•••• ${lastFour(number)}` : '')

if (typeof window !== 'undefined') window.addEventListener?.('pagehide', lockSession)
