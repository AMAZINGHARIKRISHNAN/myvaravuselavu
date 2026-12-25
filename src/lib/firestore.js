import {
  collection,
  doc,
  addDoc,
  updateDoc,
  deleteDoc,
  setDoc,
  getDoc,
  onSnapshot,
  getDocs,
  query,
  orderBy,
  writeBatch,
  Timestamp,
  waitForPendingWrites,
  getDocFromServer,
} from 'firebase/firestore'
import { db } from './firebase'
import { decode, encode, findItem, forgetWritesTo, isGone, outboxItems, putItem, removeItem, updateItem } from './outbox'
import { setPendingIds } from './syncStatus'

const userCollection = (uid, name) => collection(db, 'users', uid, name)
const userDoc = (uid, name, id) => doc(db, 'users', uid, name, id)

// One-shot read (no live subscription) — for on-demand features like the
// image report that shouldn't keep a listener open.
export async function fetchCollectionOnce(uid, name) {
  const snap = await getDocs(userCollection(uid, name))
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }))
}

// Whether the tax vault already exists, asked of the SERVER: the phone's copy
// can look empty offline, and making a second vault would lock away every
// encrypted record. Throws when the server cannot be reached.
export async function vaultExistsOnServer(uid) {
  const snap = await getDocFromServer(userDoc(uid, 'taxVault', 'main'))
  return snap.exists()
}

// Named documents, read once. For the pieces of one encrypted tax document,
// whose ids are known, so the collection itself is never downloaded.
export async function fetchDocsOnce(uid, name, ids) {
  const snaps = await Promise.all(ids.map((id) => getDoc(userDoc(uid, name, id))))
  return snaps.filter((s) => s.exists()).map((s) => ({ id: s.id, ...s.data() }))
}

// ---- Generic collection helpers (income, expenses, transfers) ----

// One live query per collection, newest first. Date windows are applied by the
// caller against this result (see withinRange) rather than by the server: the
// app already loads every collection in full somewhere, so a narrower query was
// never a smaller download — only an extra one.
//
// Metadata changes are included so Firestore's pending-writes flag reaches the
// "waiting to sync" marks. A snapshot that only changes that flag carries no
// new data, so it updates the marks without handing screens a new array.
export function subscribeToCollection(uid, name, { onData, onError } = {}) {
  const q = query(userCollection(uid, name), orderBy('date', 'desc'))
  let first = true
  const unsub = onSnapshot(
    q,
    { includeMetadataChanges: true },
    (snap) => {
      setPendingIds(
        name,
        snap.docs.filter((d) => d.metadata?.hasPendingWrites).map((d) => d.id)
      )
      const changed = typeof snap.docChanges === 'function' ? snap.docChanges().length > 0 : true
      if (!first && !changed) return
      first = false
      onData(snap.docs.map((d) => ({ id: d.id, ...d.data() })))
    },
    onError
  )
  return () => {
    unsub()
    setPendingIds(name, [])
  }
}


// Every record gets a date, always.
//
// The live query orders by `date`, and Firestore NEVER returns a document that
// is missing the field being ordered on. A record written without one is not
// merely misplaced — it is invisible to every screen, cannot be searched,
// edited, or even deleted through the app, and leaves no error behind. It is
// simply gone while still costing storage.
//
// So the write layer refuses to create one. `date` is the only field defaulted
// here rather than left to the caller, because it is the only field whose
// absence makes a record unreachable. Now stamped when missing, which is the
// truthful answer for a record being written now.
const withDate = (data) => (data?.date ? data : { ...data, date: Timestamp.now() })
// Collections whose records have no date of their own (a recurring item is a
// rule, not an event), so a queued create doesn't stamp one on.
const UNDATED = new Set(['recurring'])
const stamped = (name, data) => (UNDATED.has(name) ? { ...data } : withDate(data))

export function addRecord(uid, name, data) {
  return addDoc(userCollection(uid, name), {
    ...withDate(data),
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  })
}

export function updateRecord(uid, name, id, data) {
  return updateDoc(userDoc(uid, name, id), {
    ...data,
    updatedAt: Timestamp.now(),
  })
}

export function deleteRecord(uid, name, id) {
  forgetWritesTo(uid, name, id)
  return deleteDoc(userDoc(uid, name, id))
}

// Atomic multi-record write: every op lands together or none do — so a
// linked pair (trip + its expense mirror, order + its expense, claim + its
// income) can never be half-saved by a dropped connection.
//   {op:'set', name, data, id?}    — create; id auto-generated unless given
//                                    (a fixed id makes the write idempotent:
//                                    two devices writing it can't duplicate)
//   {op:'update', name, id, data}
//   {op:'delete', name, id}
// `data` may be a function (ids) => ({...}) to reference the generated id of
// any other op in the same commit — that's how both sides link to each other
// before either exists.
//
// Firestore commits at most 500 operations at once. Splitting silently would
// throw away the all-or-nothing guarantee this function exists to provide, so
// it refuses instead — loudly, and in words a caller can put in front of the
// user. Callers whose work genuinely divides (a month of commute days, a CSV
// import) chunk it themselves into commits that each stay whole.
const BATCH_LIMIT = 500

export async function commitOps(uid, ops) {
  if (ops.length > BATCH_LIMIT) {
    throw new Error(
      `Too many changes to save at once (${ops.length} of a maximum ${BATCH_LIMIT}). Do it in smaller pieces.`
    )
  }
  const batch = writeBatch(db)
  const ids = ops.map((o) => o.id ?? (o.op === 'set' ? doc(userCollection(uid, o.name)).id : null))
  ops.forEach((o, i) => {
    const ref = userDoc(uid, o.name, ids[i])
    const data = typeof o.data === 'function' ? o.data(ids) : o.data
    if (o.op === 'set') {
      batch.set(ref, { ...stamped(o.name, data), createdAt: Timestamp.now(), updatedAt: Timestamp.now() })
    } else if (o.op === 'update') {
      batch.update(ref, { ...data, updatedAt: Timestamp.now() })
    } else {
      batch.delete(ref)
    }
  })
  ops.forEach((o, i) => o.op === 'delete' && forgetWritesTo(uid, o.name, ids[i]))
  await batch.commit()
  return ids
}

// ---- Saving without waiting for the server ---------------------------------
//
// commitOps above waits until the server confirms, which on a weak signal can
// take minutes. queueOps commits the same way but returns at once: Firestore
// has already applied the write to the phone's offline copy, so screens show
// it immediately and Firestore keeps retrying the upload by itself.
//
// Every id is decided here, before anything is written, and every timestamp is
// fixed too. Sending the same item again therefore overwrites the very same
// documents with the very same data: a retry can never create a duplicate.
//
// Returns { ids, done }. `done` never rejects; it resolves to { ok: true } once
// the server has the write, or { ok: false, error } if the server refused it.
// A refused item stays in the outbox, where the app offers to send it again.

const inFlight = new Set()

export function queueOps(uid, ops, { label = 'Entry' } = {}) {
  if (ops.length === 0) throw new Error('Nothing to save.')
  if (ops.length > BATCH_LIMIT) {
    throw new Error(
      `Too many changes to save at once (${ops.length} of a maximum ${BATCH_LIMIT}). Do it in smaller pieces.`
    )
  }
  const ids = ops.map((o) => o.id ?? (o.op === 'set' ? doc(userCollection(uid, o.name)).id : null))
  const now = Timestamp.now()
  const resolved = ops.map((o, i) => {
    const data = typeof o.data === 'function' ? o.data(ids) : o.data
    if (o.op === 'set') {
      return { op: 'set', name: o.name, id: ids[i], data: { ...stamped(o.name, data), createdAt: now, updatedAt: now } }
    }
    if (o.op === 'update') return { op: 'update', name: o.name, id: ids[i], data: { ...data, updatedAt: now } }
    return { op: 'delete', name: o.name, id: ids[i] }
  })
  resolved.forEach((o) => o.op === 'delete' && forgetWritesTo(uid, o.name, o.id))
  const key = `${Date.now()}-${ids.join('-')}`
  let stored
  try {
    stored = { ops: encode(resolved), raw: false }
  } catch {
    stored = { ops: resolved, raw: true }
  }
  putItem({ key, uid, label, at: Date.now(), status: 'pending', error: null, ...stored })
  return { ids, done: sendQueued(key) }
}

const opsOf = (item) =>
  item.raw ? item.ops : decode(item.ops, (seconds, nanoseconds) => new Timestamp(seconds, nanoseconds))

// Plain words for what the server said, shown next to the entry.
export function describeWriteError(err) {
  switch (err?.code) {
    case 'permission-denied':
    case 'unauthenticated':
      return 'The server refused it. Try signing out and in again.'
    case 'resource-exhausted':
      return "Firebase's daily free limit was reached."
    case 'invalid-argument':
      return 'The server did not accept some of its details.'
    case 'not-found':
      return 'The record it changes no longer exists.'
    default:
      return err?.message || 'The server did not accept it.'
  }
}

// Commits an outbox item: a first send, or the "Try again" button.
export function sendQueued(key) {
  const item = findItem(key)
  if (!item) return Promise.resolve({ ok: false, error: new Error('Already gone') })
  updateItem(key, { status: 'pending', error: null })
  inFlight.add(key)
  const fail = (err) => {
    inFlight.delete(key)
    updateItem(key, { status: 'failed', error: describeWriteError(err) })
    return { ok: false, error: err }
  }
  let batch
  try {
    batch = writeBatch(db)
    // Records deleted since are not written back — see forgetWritesTo.
    for (const o of opsOf(item).filter((op) => !isGone(item, op))) {
      const ref = userDoc(item.uid, o.name, o.id)
      if (o.op === 'set') batch.set(ref, o.data)
      else if (o.op === 'update') batch.update(ref, o.data)
      else batch.delete(ref)
    }
  } catch (err) {
    return Promise.resolve(fail(err))
  }
  return batch.commit().then(() => {
    inFlight.delete(key)
    removeItem(key)
    return { ok: true }
  }, fail)
}

const millis = (t) => (typeof t?.toMillis === 'function' ? t.toMillis() : t instanceof Date ? t.getTime() : null)

// Saves left waiting when the app was last closed.
//
// Firestore keeps uploading them after a restart, but the promise that would
// have reported a refusal belonged to the old session. So once Firestore says
// every earlier write has been dealt with, each one is looked up on the server.
// If it is there, with this save's timestamp or a newer one, it is done.
// If not, it is marked as failed so it can be sent again.
export async function confirmEarlierSaves(uid) {
  const stale = outboxItems().filter((i) => i.uid === uid && i.status === 'pending' && !inFlight.has(i.key))
  if (stale.length === 0) return
  stale.forEach((i) => inFlight.add(i.key))
  try {
    await waitForPendingWrites(db)
    for (const item of stale) {
      // Re-read: a record deleted on this phone may have been forgotten while
      // this waited, and its absence on the server is then not a failure.
      const current = findItem(item.key)
      if (!current) continue
      const check = opsOf(current).find((o) => o.op !== 'delete' && !isGone(current, o))
      if (!check) {
        removeItem(item.key)
        continue
      }
      try {
        const snap = await getDocFromServer(userDoc(uid, check.name, check.id))
        const theirs = snap.exists() ? millis(snap.data()?.updatedAt) : null
        const ours = millis(check.data.updatedAt)
        if (theirs !== null && ours !== null && theirs >= ours) removeItem(item.key)
        else updateItem(item.key, { status: 'failed', error: 'It did not reach the server.' })
      } catch {
        // Still offline: leave it waiting and check again next launch.
      }
    }
  } finally {
    stale.forEach((i) => inFlight.delete(i.key))
  }
}

// Batched insert for CSV imports — one commit per chunk instead of one write per row.
// Firestore caps batches at 500 operations.
export async function addRecords(uid, name, records) {
  const CHUNK = 450
  for (let i = 0; i < records.length; i += CHUNK) {
    const batch = writeBatch(db)
    for (const data of records.slice(i, i + CHUNK)) {
      batch.set(doc(userCollection(uid, name)), {
        ...withDate(data),
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      })
    }
    await batch.commit()
  }
  return records.length
}

// Writes records back under their original doc ids, so restoring the same
// backup twice is idempotent and records created after the backup are kept.
// A batch holds at most 450 records and about 8 MB: Firestore refuses a
// request over 10 MiB, and one encrypted document piece is ~700 KB.
const RESTORE_COUNT = 450
const RESTORE_BYTES = 8_000_000

export async function restoreRecords(uid, name, records) {
  let batch = null
  let count = 0
  let bytes = 0
  for (const { id, ...data } of records) {
    const size = JSON.stringify(data)?.length ?? 0
    if (batch && (count >= RESTORE_COUNT || bytes + size > RESTORE_BYTES)) {
      await batch.commit()
      batch = null
    }
    if (!batch) {
      batch = writeBatch(db)
      count = 0
      bytes = 0
    }
    batch.set(userDoc(uid, name, id), data)
    count++
    bytes += size
  }
  if (batch) await batch.commit()
  return records.length
}

// ---- iPhone Shortcut inbox (users/{uid}/shortcutInbox) — no `date` field ----
//
// Unordered on purpose: an entry may arrive without a time, and an ordered
// query would hide it. The inbox is tiny because entries are imported and
// deleted as soon as the app sees them.
export function subscribeToShortcutInbox(uid, { onData, onError } = {}) {
  return onSnapshot(
    userCollection(uid, 'shortcutInbox'),
    (snap) => onData(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
    onError
  )
}

// ---- Recurring transactions (users/{uid}/recurring) — no `date` field ----

export function subscribeToRecurring(uid, { onData, onError } = {}) {
  const q = query(userCollection(uid, 'recurring'), orderBy('dayOfMonth', 'asc'))
  return onSnapshot(
    q,
    (snap) => onData(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
    onError
  )
}

export function addRecurring(uid, data) {
  return addDoc(userCollection(uid, 'recurring'), {
    ...data,
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  })
}

export function updateRecurring(uid, id, data) {
  return updateDoc(userDoc(uid, 'recurring', id), { ...data, updatedAt: Timestamp.now() })
}

export function deleteRecurring(uid, id) {
  forgetWritesTo(uid, 'recurring', id)
  return deleteDoc(userDoc(uid, 'recurring', id))
}

// ---- Settings (single doc: users/{uid}/profile/settings) ----

const DEFAULT_SETTINGS = {
  salaryAmount: 0,
  salaryDate: 25,
  joinDate: null,
  currency: 'JPY',
  accounts: [
    { id: 'jp-debit', label: 'Rakuten Debit', country: 'JP', type: 'debit' },
    { id: 'icici-debit', label: 'ICICI Debit', country: 'IN', type: 'debit' },
  ],
  budgets: {},
  familyGoalLabel: '',
  familyGoalTarget: 0,
  emergencyFundGoal: 0,
}

const settingsDoc = (uid) => doc(db, 'users', uid, 'profile', 'settings')

export function subscribeToSettings(uid, { onData, onError }) {
  return onSnapshot(
    settingsDoc(uid),
    (snap) => onData(snap.exists() ? snap.data() : DEFAULT_SETTINGS),
    onError
  )
}

export async function ensureSettingsExist(uid) {
  const snap = await getDoc(settingsDoc(uid))
  if (!snap.exists()) {
    await setDoc(settingsDoc(uid), DEFAULT_SETTINGS)
  }
}

export async function fetchSettingsOnce(uid) {
  const snap = await getDoc(settingsDoc(uid))
  return snap.exists() ? snap.data() : null
}

// Each field named in `data` is REPLACED whole; fields not named are left
// alone. `merge: true` deep-merged maps instead, so a budget cleared in
// Settings could never be removed — the old key survived every save.
export function saveSettings(uid, data) {
  return setDoc(settingsDoc(uid), data, { mergeFields: Object.keys(data || {}) })
}

// Records already written without a date, which the live query cannot see.
//
// This is the ONLY way to find them: an unordered read. The ordered
// subscription every screen uses skips them by definition, so they cannot be
// listed, searched or deleted anywhere in the app — a check that never looked
// would never find anything, and the storage would grow quietly forever.
export async function findDatelessRecords(uid, names = []) {
  const found = []
  for (const name of names) {
    const rows = await fetchCollectionOnce(uid, name)
    for (const r of rows) if (!r.date) found.push({ ...r, collection: name })
  }
  return found
}
