// The tax vault: encryption for bank details, documents, birth dates and tax
// certificate figures, done on the phone before anything is saved.
//
// Built only from the browser's own WebCrypto (no home-made cipher):
//   - a random AES-256-GCM data key encrypts everything;
//   - that key is stored only WRAPPED (encrypted) by a key derived from your
//     passphrase with PBKDF2-SHA-256, 600,000 rounds, random 16-byte salt;
//   - every encryption uses a new random 12-byte IV.
// Changing the passphrase re-wraps the data key; nothing else is re-encrypted.
//
// The passphrase and the unwrapped key never touch storage: the key lives in
// memory only while the vault is open (lib/tax/taxSession.js). The wrapped key
// is useless without the passphrase.

export const KDF_ITERATIONS = 600_000
export const MIN_ITERATIONS = 600_000
const SALT_BYTES = 16
const IV_BYTES = 12

const subtle = () => {
  const s = globalThis.crypto?.subtle
  if (!s) throw new Error('This browser cannot encrypt. Open the app over https in a current browser.')
  return s
}
const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n))
const encoder = new TextEncoder()
const decoder = new TextDecoder()

export function toBase64(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  let s = ''
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000))
  return btoa(s)
}
export function fromBase64(text) {
  const s = atob(String(text))
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

export class WrongPassphraseError extends Error {
  constructor() {
    super('That passphrase does not open the vault.')
    this.name = 'WrongPassphraseError'
  }
}

async function passphraseKey(passphrase, salt, iterations) {
  const material = await subtle().importKey('raw', encoder.encode(String(passphrase).normalize('NFKC')), 'PBKDF2', false, ['deriveKey'])
  return subtle().deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['wrapKey', 'unwrapKey']
  )
}

async function wrapWith(dataKey, passphrase, iterations) {
  if (!(iterations >= MIN_ITERATIONS)) throw new Error(`At least ${MIN_ITERATIONS} rounds are required.`)
  const salt = random(SALT_BYTES)
  const iv = random(IV_BYTES)
  const kek = await passphraseKey(passphrase, salt, iterations)
  const wrapped = await subtle().wrapKey('raw', dataKey, kek, { name: 'AES-GCM', iv })
  return {
    v: 1,
    kdf: 'PBKDF2-SHA-256',
    iterations,
    salt: toBase64(salt),
    cipher: 'AES-256-GCM',
    wrapIv: toBase64(iv),
    wrappedKey: toBase64(new Uint8Array(wrapped)),
  }
}

async function unwrap(meta, passphrase, extractable) {
  if (meta?.v !== 1 || meta.kdf !== 'PBKDF2-SHA-256' || meta.cipher !== 'AES-256-GCM') throw new Error('Unknown vault format.')
  if (!(meta.iterations >= MIN_ITERATIONS)) throw new Error('This vault uses too few rounds.')
  const kek = await passphraseKey(passphrase, fromBase64(meta.salt), meta.iterations)
  try {
    return await subtle().unwrapKey(
      'raw',
      fromBase64(meta.wrappedKey),
      kek,
      { name: 'AES-GCM', iv: fromBase64(meta.wrapIv) },
      { name: 'AES-GCM', length: 256 },
      extractable,
      ['encrypt', 'decrypt']
    )
  } catch {
    // AES-GCM refuses to unwrap with the wrong key: that is the check.
    throw new WrongPassphraseError()
  }
}

// A new vault. Returns the metadata to store (no secret in it) and the open key.
export async function createVault(passphrase, { iterations = KDF_ITERATIONS } = {}) {
  const generated = await subtle().generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])
  const meta = await wrapWith(generated, passphrase, iterations)
  // The key kept in memory cannot be exported.
  const key = await unwrap(meta, passphrase, false)
  return { meta, key }
}

export const unlockVault = (meta, passphrase) => unwrap(meta, passphrase, false)

// New passphrase, same data key: nothing has to be encrypted again.
export async function changePassphrase(meta, oldPassphrase, newPassphrase) {
  const dataKey = await unwrap(meta, oldPassphrase, true)
  return wrapWith(dataKey, newPassphrase, Math.max(meta.iterations, KDF_ITERATIONS))
}

// `label` ties a sealed value to its place (for example 'taxPeople.bank'), so
// a value copied into another field will not open there.
const aadOf = (label) => (label ? { additionalData: encoder.encode(String(label)) } : {})

export async function sealBytes(key, bytes, label) {
  const iv = random(IV_BYTES)
  const ct = await subtle().encrypt({ name: 'AES-GCM', iv, ...aadOf(label) }, key, bytes)
  return { iv, ct: new Uint8Array(ct) }
}

export async function openBytes(key, iv, ct, label) {
  try {
    return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv, ...aadOf(label) }, key, ct))
  } catch {
    throw new Error('Could not decrypt this item. It may be damaged, or from another vault.')
  }
}

export async function seal(key, value, label) {
  const { iv, ct } = await sealBytes(key, encoder.encode(JSON.stringify(value)), label)
  return { v: 1, iv: toBase64(iv), ct: toBase64(ct) }
}

export async function open(key, sealed, label) {
  if (sealed?.v !== 1) throw new Error('Unknown sealed format.')
  const bytes = await openBytes(key, fromBase64(sealed.iv), fromBase64(sealed.ct), label)
  return JSON.parse(decoder.decode(bytes))
}

export const isSealed = (v) => v?.v === 1 && typeof v.iv === 'string' && typeof v.ct === 'string'

// ---- Passphrase rules ------------------------------------------------------

const COMMON = ['password', 'passw0rd', 'qwerty', 'letmein', 'welcome', 'iloveyou', 'admin', 'abc123', '123456', 'varavu', 'selavu']

// Null when strong enough, otherwise what to fix. 12+ characters with three
// kinds of character, or 16+ of anything (a few words is fine).
export function passphraseProblem(passphrase) {
  const p = String(passphrase || '')
  if (p.length < 12) return 'Use at least 12 characters. A few words in a row is easiest to remember.'
  if (/^(.)\1+$/.test(p)) return 'Do not repeat one character.'
  if (/^\d+$/.test(p)) return 'Do not use only numbers.'
  const lower = p.toLowerCase()
  if (COMMON.some((w) => lower.includes(w)) && p.length < 20) return 'Avoid common words like "password".'
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(p)).length
  if (p.length < 16 && kinds < 3) return 'Mix capitals, small letters, numbers or symbols, or make it 16 characters or longer.'
  return null
}

// The vault passphrase must not be the app PIN. `isPin` is lib/appLock's
// verifyPin, passed in so this file has no storage access of its own.
export async function passphraseProblemWithPin(passphrase, { isPin } = {}) {
  const problem = passphraseProblem(passphrase)
  if (problem) return problem
  if (isPin && (await isPin(String(passphrase)))) return 'Use something different from your app PIN.'
  return null
}
