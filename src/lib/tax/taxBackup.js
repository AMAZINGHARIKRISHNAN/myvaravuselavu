// Backup, restore and "delete all" for the Tax tab's own data.
//
// The backup is a copy of the tax collections exactly as Firestore holds
// them. Nothing is decrypted to make it and nothing is encrypted again:
//   - birth dates, bank details, certificate figures, and every document
//     with its name, are already sealed with the vault's data key
//     (AES-256-GCM, lib/tax/vault.js) and stay sealed in the file;
//   - taxVault/main goes in too. It holds that data key WRAPPED by the vault
//     passphrase (PBKDF2, 600,000 rounds), so the file opens with the same
//     passphrase and with nothing else.
// What is NOT sealed, here or in Firestore: names you use, relations, the
// bank's name and last 4 digits, ticks, plans, deadlines, and the tax fields
// on transfers (who it was for, route, notes). See PLAIN_PARTS.
//
// This file only builds and checks. Reading and writing Firestore is done by
// the caller with fetchCollectionOnce and queueOps.
import { SEAL_LABELS, TAX_COLLECTIONS, TRANSFER_TAX_KEYS, transferTaxUpdate } from './taxModel'
import { isSealed, open } from './vault'

export const BACKUP_FORMAT = 'mvs-tax-backup'
export const BACKUP_VERSION = 1

// Shown beside the buttons, so it is clear what a backup file protects.
export const SEALED_PARTS = ['Dates of birth', 'Bank details: holder, bank, branch, IFSC, account number, notes', 'Every document, with its file name', 'Tax certificate figures']
export const PLAIN_PARTS = ['Names you use and relations', "The bank's name and the last 4 digits", 'Plans and deadlines', 'Who each transfer was for, its route and notes', 'How many documents there are, and of which kind']

// Under queueOps' limit of 500, and under Firestore's 10 MiB a request: one
// encrypted document piece is about 700 KB.
export const BATCH_OPS = 400
export const BATCH_BYTES = 8_000_000

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const isPlain = (v) => isObject(v) && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null)
const isTimestamp = (v) => typeof v?.toDate === 'function' && typeof v.seconds === 'number' && typeof v.nanoseconds === 'number'

// ---- Dates in and out of JSON ----------------------------------------------
//
// JSON has no dates. A Firestore Timestamp is written as
// { "__ts": [seconds, nanoseconds] } and a Date as { "__date": milliseconds },
// and both are rebuilt on the way back.

export function encodeValue(value) {
  if (value === null || value === undefined) return null
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('A record holds a number that cannot be saved to a file.')
    return value
  }
  if (typeof value !== 'object') return value
  if (isTimestamp(value)) return { __ts: [value.seconds, value.nanoseconds] }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new Error('A record holds a date that cannot be saved to a file.')
    return { __date: value.getTime() }
  }
  if (Array.isArray(value)) return value.map(encodeValue)
  if (isPlain(value)) return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => [k, encodeValue(v)]))
  throw new Error('A record holds something that cannot be saved to a file.')
}

const toDate = (seconds, nanoseconds) => new Date(seconds * 1000 + Math.floor(nanoseconds / 1e6))

// `timestamp(seconds, nanoseconds)` builds the value to store. Without one a
// Date is made, which Firestore stores as a Timestamp to the millisecond.
export function decodeValue(value, timestamp = toDate) {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map((v) => decodeValue(v, timestamp))
  if ('__ts' in value) return timestamp(value.__ts[0], value.__ts[1])
  if ('__date' in value) return new Date(value.__date)
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, decodeValue(v, timestamp)]))
}

function checkValue(value, where) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`This backup has a bad number in ${where}.`)
    return
  }
  if (Array.isArray(value)) return value.forEach((v) => checkValue(v, where))
  if (!isPlain(value)) throw new Error(`This backup has a bad value in ${where}.`)
  if ('__ts' in value) {
    const t = value.__ts
    const ok = Object.keys(value).length === 1 && Array.isArray(t) && t.length === 2 && Number.isInteger(t[0]) && Number.isInteger(t[1]) && t[1] >= 0 && t[1] < 1e9 && Math.abs(t[0]) < 253402300800
    if (!ok) throw new Error(`This backup has a bad date in ${where}.`)
    return
  }
  if ('__date' in value) {
    if (Object.keys(value).length !== 1 || !Number.isFinite(value.__date) || Math.abs(value.__date) > 8.64e15) throw new Error(`This backup has a bad date in ${where}.`)
    return
  }
  Object.values(value).forEach((v) => checkValue(v, where))
}

// A Firestore document id: no slash, not "." or "..", not __reserved__.
const goodId = (id) => typeof id === 'string' && id.length > 0 && id.length <= 200 && !id.includes('/') && id !== '.' && id !== '..' && !/^__.*__$/.test(id) && id.trim() === id

// Handled apart from the rest: the vault record, and documents with their pieces.
const FILE_PARTS = ['taxVault', 'taxFiles', 'taxFileChunks']

const hasTax = (t) => TRANSFER_TAX_KEYS.some((k) => t?.[k] !== undefined && t[k] !== null)

// ---- Making a backup ---------------------------------------------------------

// collections: { taxVault: [docs], taxPeople: [docs], ... } with every tax
// collection present, each doc as read ({ id, ...fields }).
// transfers: the ordinary transfers; only their tax fields are copied, so the
// links to people and receipts can be put back.
export function backupDocument(collections, { madeAt = new Date(), transfers = [] } = {}) {
  const out = {}
  for (const name of TAX_COLLECTIONS) {
    const docs = collections?.[name]
    if (!Array.isArray(docs)) throw new Error('Could not read all of the tax data. Nothing was saved to a file.')
    out[name] = [...docs]
      .sort((a, b) => String(a.id).localeCompare(String(b.id)))
      .map((d) => {
        if (!goodId(d?.id)) throw new Error('A tax record has no usable id. Nothing was saved to a file.')
        return encodeValue(d)
      })
  }
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    madeAt: new Date(madeAt).toISOString(),
    collections: out,
    transferTax: transfers
      .filter((t) => goodId(t?.id) && hasTax(t))
      .map((t) => encodeValue({ id: t.id, ...Object.fromEntries(TRANSFER_TAX_KEYS.filter((k) => t[k] !== undefined && t[k] !== null).map((k) => [k, t[k]])) })),
  }
}

// Documents whose pieces are not all there: such a backup could not give them
// back. Zero is the only good answer.
export function incompleteFiles(collections) {
  const have = new Map()
  for (const p of collections?.taxFileChunks || []) have.set(p.fileId, (have.get(p.fileId) || 0) + 1)
  return (collections?.taxFiles || []).filter((f) => (have.get(f.id) || 0) !== (f.chunks || 0)).length
}

// ---- Checking a backup file --------------------------------------------------

const WRONG_FILE = 'This is not a tax backup file.'

// The whole file is checked before anything is written. Returns the backup.
export function validateBackup(data) {
  if (!isObject(data) || data.format !== BACKUP_FORMAT) throw new Error(WRONG_FILE)
  if (data.version !== BACKUP_VERSION) throw new Error(`This backup is version ${String(data.version)}. This app reads version ${BACKUP_VERSION}.`)
  if (typeof data.madeAt !== 'string' || Number.isNaN(new Date(data.madeAt).getTime())) throw new Error('This backup has no valid date.')
  if (!isObject(data.collections)) throw new Error(WRONG_FILE)
  for (const [name, docs] of Object.entries(data.collections)) {
    if (!TAX_COLLECTIONS.includes(name)) throw new Error(`This backup holds something that is not tax data: ${String(name).slice(0, 40)}.`)
    if (!Array.isArray(docs)) throw new Error(`This backup is damaged: ${name} is not a list.`)
    const seen = new Set()
    for (const d of docs) {
      if (!isPlain(d) || !goodId(d.id)) throw new Error(`This backup has a record with a bad id in ${name}.`)
      if (seen.has(d.id)) throw new Error(`This backup has the same record twice in ${name}.`)
      seen.add(d.id)
      checkValue(d, name)
    }
  }
  const vault = data.collections.taxVault || []
  if (vault.some((d) => d.id !== 'main' || d.v !== 1 || typeof d.wrappedKey !== 'string' || typeof d.salt !== 'string' || typeof d.wrapIv !== 'string' || !Number.isInteger(d.iterations))) {
    throw new Error('This backup has a vault record this app cannot use.')
  }
  for (const c of data.collections.taxFileChunks || []) {
    if (typeof c.fileId !== 'string' || !Number.isInteger(c.i) || c.i < 0 || typeof c.data !== 'string') throw new Error('This backup has a damaged document piece.')
  }
  for (const f of data.collections.taxFiles || []) {
    if (!Number.isInteger(f.chunks) || f.chunks < 0 || typeof f.iv !== 'string' || !isSealed(f.meta)) throw new Error('This backup has a damaged document record.')
  }
  if (data.transferTax !== undefined) {
    if (!Array.isArray(data.transferTax)) throw new Error('This backup is damaged: the transfer links are not a list.')
    const seen = new Set()
    for (const t of data.transferTax) {
      if (!isPlain(t) || !goodId(t.id) || seen.has(t.id)) throw new Error('This backup has a transfer link with a bad id.')
      seen.add(t.id)
      if (Object.keys(t).some((k) => k !== 'id' && !TRANSFER_TAX_KEYS.includes(k))) throw new Error('This backup would change more than the tax fields of a transfer.')
      checkValue(t, 'transfer links')
    }
  }
  return data
}

export function parseBackup(text) {
  let data
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error(WRONG_FILE)
  }
  return validateBackup(data)
}

// What a backup holds, for the "Restore this?" question.
export function backupSummary(backup) {
  const n = (name) => backup.collections?.[name]?.length || 0
  return {
    madeOn: String(backup.madeAt).slice(0, 10),
    hasVault: n('taxVault') > 0,
    people: n('taxPeople'),
    plans: n('taxPlans'),
    documents: n('taxFiles'),
    certificates: n('taxCertificates'),
    deadlines: n('taxDeadlines'),
    transferLinks: backup.transferTax?.length || 0,
    records: TAX_COLLECTIONS.reduce((s, name) => s + n(name), 0),
  }
}

// Whether the vault that is open now can read this backup's sealed parts:
//   'same'       yes: keep the vault (and passphrase) there is now
//   'different'  no: it was sealed by another vault
//   'none'       the backup has nothing sealed, so any vault will do
export async function backupKeyCheck(backup, key) {
  const c = backup.collections || {}
  const probes = []
  for (const p of c.taxPeople || []) {
    if (isSealed(p.birth)) probes.push([p.birth, SEAL_LABELS.birth])
    if (isSealed(p.bank)) probes.push([p.bank, SEAL_LABELS.bank])
  }
  for (const f of c.taxFiles || []) if (isSealed(f.meta)) probes.push([f.meta, `${SEAL_LABELS.fileMeta}:${f.id}`])
  for (const r of c.taxCertificates || []) if (isSealed(r.figures)) probes.push([r.figures, SEAL_LABELS.certificate])
  if (probes.length === 0) return 'none'
  // One that opens is proof. A few are tried in case one record is damaged.
  for (const [sealed, label] of probes.slice(0, 3)) {
    try {
      await open(key, sealed, label)
      return 'same'
    } catch {
      // try the next
    }
  }
  return 'different'
}

// ---- Restoring ---------------------------------------------------------------

// Groups that must not be split go in whole; batches stay under both limits.
function pack(units, maxOps = BATCH_OPS, maxBytes = BATCH_BYTES) {
  const batches = []
  let current = []
  let bytes = 0
  const flush = () => {
    if (current.length) batches.push(current)
    current = []
    bytes = 0
  }
  for (const unit of units) {
    const size = unit.reduce((s, o) => s + o.size, 0)
    const whole = unit.length <= maxOps && size <= maxBytes
    if (whole && (current.length + unit.length > maxOps || bytes + size > maxBytes)) flush()
    for (const o of unit) {
      if (current.length + 1 > maxOps || (current.length && bytes + o.size > maxBytes)) flush()
      const { size: s, ...op } = o
      current.push(op)
      bytes += s
    }
  }
  flush()
  return batches
}

export const opBatches = (ops, size = BATCH_OPS) => pack(ops.map((o) => [{ ...o, size: 0 }]), size)

// The writes that put a backup back, as batches for queueOps (each one lands
// whole). Every record goes back under its own id: a record with the same id
// is replaced, anything else already there is left alone.
//   keepVault    leave taxVault/main as it is now (same vault, maybe a newer
//                passphrase). Without it the backup's vault record is written.
//   transferIds  ids of transfers that exist now; tax fields are put back on
//                those only, and never on a transfer that is gone.
//   timestamp    (seconds, nanoseconds) => value, for stored dates
export function restoreOps(backup, { keepVault = false, transferIds = null, timestamp } = {}) {
  validateBackup(backup)
  const c = backup.collections
  const setOp = (name, doc) => {
    const { id, ...data } = doc
    return { op: 'set', name, id, data: decodeValue(data, timestamp), size: JSON.stringify(data).length }
  }
  const units = []
  if (!keepVault) for (const d of c.taxVault || []) units.push([setOp('taxVault', d)])
  for (const name of TAX_COLLECTIONS.filter((n) => !FILE_PARTS.includes(n))) for (const d of c[name] || []) units.push([setOp(name, d)])
  // A document and its pieces together, so it is never half there.
  const pieces = new Map()
  for (const p of c.taxFileChunks || []) pieces.set(p.fileId, [...(pieces.get(p.fileId) || []), p])
  for (const f of c.taxFiles || []) {
    units.push([setOp('taxFiles', f), ...(pieces.get(f.id) || []).map((p) => setOp('taxFileChunks', p))])
    pieces.delete(f.id)
  }
  for (const rest of pieces.values()) for (const p of rest) units.push([setOp('taxFileChunks', p)])
  const known = transferIds ? new Set(transferIds) : new Set()
  for (const t of backup.transferTax || []) {
    if (!known.has(t.id)) continue
    const { id, ...fields } = t
    units.push([{ op: 'update', name: 'transfers', id, data: transferTaxUpdate(decodeValue(fields, timestamp)), size: JSON.stringify(fields).length }])
  }
  return pack(units)
}

// ---- Deleting everything -----------------------------------------------------

// Every tax record, deleted. Also the tax fields on ordinary transfers
// (taxPersonId, route, receipt links...): they live on the `transfers`
// records themselves, and left behind they would point at people and
// documents that no longer exist, and still say who the money was for. They
// are set to null; the transfers themselves, with their amounts and dates,
// are not touched. The vault record goes last, so if a step fails the vault
// can still be opened to try again.
export function deleteAllOps(collections, { transfers = [] } = {}) {
  const order = ['taxFileChunks', 'taxFiles', ...TAX_COLLECTIONS.filter((n) => !FILE_PARTS.includes(n))]
  const remove = (name) => (collections?.[name] || []).filter((d) => goodId(d?.id)).map((d) => ({ op: 'delete', name, id: d.id }))
  const cleared = transferTaxUpdate({})
  return [
    ...order.flatMap(remove),
    ...transfers.filter((t) => goodId(t?.id) && hasTax(t)).map((t) => ({ op: 'update', name: 'transfers', id: t.id, data: { ...cleared } })),
    ...remove('taxVault'),
  ]
}
