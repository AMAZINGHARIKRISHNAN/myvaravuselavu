// Saves that have been written on this phone but not yet confirmed by the
// server.
//
// Firestore already keeps every write in its offline cache and uploads it by
// itself when the signal comes back, so the entry form no longer waits for the
// server. What Firestore does NOT do is tell anyone when the server refuses a
// write: it quietly takes the entry back out of the cache and the record is
// gone. This list is how the app notices that and offers to send it again.
//
// Each item keeps the exact operations it committed, ids included, so sending
// it again overwrites the same documents instead of creating a second copy.
// Items are mirrored to localStorage so a save made just before the app was
// closed can still be checked on the next launch.
//
// This module only stores and broadcasts. Committing lives in firestore.js.

const STORAGE_KEY = 'mvs-outbox-v1'

const listeners = new Set()
let items = load()

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function persist() {
  // Items whose data could not be turned into JSON live in memory only.
  let kept = items.filter((i) => !i.raw)
  for (;;) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(kept))
      return
    } catch {
      // Storage full or blocked. A receipt photo can be most of the space, and
      // failing here used to leave EVERY waiting save unremembered. Leave out
      // the biggest one and try again; it still works in memory, and Firestore
      // still uploads it.
      if (kept.length === 0) return
      const sizes = kept.map((i) => JSON.stringify(i).length)
      const biggest = sizes.indexOf(Math.max(...sizes))
      kept = kept.filter((_, i) => i !== biggest)
    }
  }
}

function change(next) {
  items = next
  persist()
  listeners.forEach((fn) => fn())
}

export const outboxItems = () => items

export function subscribeOutbox(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export const findItem = (key) => items.find((i) => i.key === key)

export function putItem(item) {
  change([...items.filter((i) => i.key !== item.key), item])
}

export function updateItem(key, patch) {
  if (!findItem(key)) return
  change(items.map((i) => (i.key === key ? { ...i, ...patch } : i)))
}

export function removeItem(key) {
  if (!findItem(key)) return
  change(items.filter((i) => i.key !== key))
}

// A record this phone deleted while a save that wrote it was still waiting.
//
// Without this, the next launch looked the record up, found nothing on the
// server — because the delete had landed — and reported the save as failed;
// "Try again" then brought the deleted record back. The writes to that record
// are marked gone, so they are neither checked nor sent again, and an entry
// with nothing else left to write is dropped.
const pathOf = (o) => `${o.name}/${o.id}`

export const isGone = (item, op) => Boolean(item?.gone?.includes(pathOf(op)))

export function forgetWritesTo(uid, name, id) {
  const path = `${name}/${id}`
  let touched = false
  const next = []
  for (const item of items) {
    // Names and ids are plain strings, so the stored ops can be read as-is.
    const ops = Array.isArray(item.ops) ? item.ops : []
    if (item.uid !== uid || !ops.some((o) => o?.op !== 'delete' && pathOf(o) === path)) {
      next.push(item)
      continue
    }
    touched = true
    const gone = [...new Set([...(item.gone || []), path])]
    const left = ops.some((o) => o?.op !== 'delete' && !gone.includes(pathOf(o)))
    if (left) next.push({ ...item, gone })
  }
  if (touched) change(next)
}

// For tests: forget everything, in memory and in storage.
export function resetOutbox() {
  items = []
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // ignore
  }
  listeners.forEach((fn) => fn())
}

// ---- Turning write data into JSON and back --------------------------------
//
// Entry data holds Dates and Firestore Timestamps, which JSON cannot carry.
// They are tagged on the way in and rebuilt on the way out. Anything else that
// is not plain data makes encode() throw, and the caller keeps that item in
// memory instead.

const isTimestamp = (v) =>
  typeof v?.toMillis === 'function' && typeof v.seconds === 'number' && typeof v.nanoseconds === 'number'

export function encode(value) {
  if (value === null || typeof value !== 'object') return value
  if (value instanceof Date) return { __date: value.getTime() }
  if (isTimestamp(value)) return { __ts: [value.seconds, value.nanoseconds] }
  if (Array.isArray(value)) return value.map(encode)
  if (Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, encode(v)]))
  }
  throw new Error('This value cannot be stored on the phone')
}

export function decode(value, makeTimestamp) {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map((v) => decode(v, makeTimestamp))
  if (typeof value.__date === 'number') return new Date(value.__date)
  if (Array.isArray(value.__ts)) return makeTimestamp(value.__ts[0], value.__ts[1])
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, decode(v, makeTimestamp)]))
}
