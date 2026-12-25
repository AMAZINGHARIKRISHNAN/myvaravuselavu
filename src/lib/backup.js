// Full-account backup & restore: every collection plus settings in one JSON
// file. The last-resort safety net on the free plan, which has no server
// backups. Restore writes records back under their original ids, so it's
// idempotent and never duplicates.
import { fetchCollectionOnce, fetchSettingsOnce, restoreRecords, saveSettings } from './firestore'
import { TAX_COLLECTIONS } from './tax/taxModel'

export const BACKUP_APP = 'myvaravuselavu'
export const BACKUP_VERSION = 1
const COLLECTIONS = ['expenses', 'income', 'transfers', 'friendPurchases', 'recurring', 'groups', 'groupExpenses', 'commuteTrips', 'commuteClaims', 'pasmoRecharges', 'cashCounts', 'onlineOrders', 'storePoints', 'officeReimbursements', 'commutePasses', 'windfalls', 'losses', 'withdrawals', 'accountEntries', 'monthAudits', 'reconciles', 'notes', 'trips',
  // Tax data is stored encrypted, so the backup holds it encrypted too, with
  // the wrapped vault key: it opens only with the vault passphrase.
  ...TAX_COLLECTIONS]

// Firestore Timestamps don't survive JSON — tag them so restore can turn
// them back into real dates instead of dead {seconds, nanoseconds} husks.
function serializeValue(value) {
  if (value && typeof value.toDate === 'function') {
    return { __type: 'timestamp', value: value.toDate().toISOString() }
  }
  if (value instanceof Date) {
    return { __type: 'timestamp', value: value.toISOString() }
  }
  if (Array.isArray(value)) return value.map(serializeValue)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, serializeValue(item)]))
  }
  return value
}

function deserializeValue(value) {
  if (value instanceof Date) return value
  if (value && typeof value === 'object' && value.__type === 'timestamp') {
    return new Date(value.value)
  }
  if (Array.isArray(value)) return value.map(deserializeValue)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, deserializeValue(item)]))
  }
  return value
}

export function serializeRecord(record) {
  return Object.fromEntries(Object.entries(record).map(([k, v]) => [k, serializeValue(v)]))
}

export function deserializeRecord(record) {
  return Object.fromEntries(Object.entries(record).map(([k, v]) => [k, deserializeValue(v)]))
}

export function parseBackup(text) {
  let data
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('Not a valid backup file')
  }
  return validateBackup(data)
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

function validateValue(value) {
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) throw new Error('Backup contains an invalid timestamp')
    return
  }
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new Error('Backup contains an invalid number')
  }
  if (!value || typeof value !== 'object') return
  if (value.__type === 'timestamp') {
    if (typeof value.value !== 'string' || !Number.isFinite(new Date(value.value).getTime())) {
      throw new Error('Backup contains an invalid timestamp')
    }
    return
  }
  Object.values(value).forEach(validateValue)
}

// Validate the ENTIRE file before the first write, including later collections.
// Older v1 exports may omit collections added after the export was made.
export function validateBackup(data) {
  if (data?.app !== BACKUP_APP || !isObject(data.collections)) {
    throw new Error('Not a MyVaravuSelavu backup file')
  }
  if (data.version !== BACKUP_VERSION) {
    throw new Error(`Unsupported backup version: ${String(data.version)}. Expected ${BACKUP_VERSION}`)
  }
  for (const [name, records] of Object.entries(data.collections)) {
    if (!COLLECTIONS.includes(name)) throw new Error(`Unknown backup collection: ${name}`)
    if (!Array.isArray(records)) throw new Error(`Backup collection ${name} must be a list`)
    const ids = new Set()
    for (const record of records) {
      if (!isObject(record) || typeof record.id !== 'string' || !record.id.trim() ||
        record.id.includes('/') || record.id === '.' || record.id === '..') {
        throw new Error(`Invalid record ID in ${name}`)
      }
      if (ids.has(record.id)) throw new Error(`Duplicate record ID in ${name}: ${record.id}`)
      ids.add(record.id)
      validateValue(record)
    }
  }
  if (data.settings != null && !isObject(data.settings)) {
    throw new Error('Backup settings must be an object')
  }
  if (data.exportedAt !== undefined &&
    (typeof data.exportedAt !== 'string' || !Number.isFinite(new Date(data.exportedAt).getTime()))) {
    throw new Error('Backup contains an invalid export date')
  }
  validateValue(data.settings)
  return data
}

const withoutKey = ({ geminiKey: _key, ...rest }) => rest

export async function buildBackup(uid) {
  // All twenty-odd collections at once. They do not depend on each other, and
  // fetching them one after another made an export twenty-odd round trips long
  // — noticeably slow on a phone, for no reason.
  const [settings, ...fetched] = await Promise.all([
    fetchSettingsOnce(uid),
    ...COLLECTIONS.map((name) => fetchCollectionOnce(uid, name)),
  ])
  const collections = Object.fromEntries(
    COLLECTIONS.map((name, i) => [name, fetched[i].map(serializeRecord)])
  )
  return {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    collections,
    // Without the Gemini key: a backup is a plain file that gets sent around.
    // Restoring leaves the one in the account as it is.
    settings: settings ? serializeRecord(withoutKey(settings)) : null,
  }
}

// ---- Month markers never go backwards ---------------------------------------
//
// "Salary logged for 2026-08", "reviewed 2026-07": each marker stops a prompt
// from coming back. Restoring an older backup used to roll them back, so the
// salary card re-appeared and a second tap booked the salary twice. On restore
// each one keeps whichever month is later — the backup's or the current one.
// The date of the last backup is one of them: the file being restored was made
// before it was set.
export const MONTH_MARKERS = ['salaryLoggedMonth', 'lastReviewedMonth', 'lastAuditedMonth', 'lastBackupAt']

const later = (a, b) => (typeof a === 'string' && typeof b === 'string' ? (a > b ? a : b) : a ?? b)

// The settings to write. `current` null = unknown: the markers are then left
// out, and the merge-save keeps whatever the account already has.
export function keepLaterMarkers(restored, current) {
  const out = { ...restored }
  for (const key of MONTH_MARKERS) {
    if (!(key in out)) continue
    if (current === null) delete out[key]
    else out[key] = later(out[key], current?.[key])
  }
  return out
}

// Same rule for a recurring item's lastGeneratedMonth: rolling it back would
// post that month's rent or subscription a second time.
export function keepLaterRecurring(records, currentRecords = []) {
  const now = new Map(currentRecords.map((r) => [r.id, r]))
  return records.map((r) => {
    const mine = now.get(r.id)?.lastGeneratedMonth
    return mine && later(r.lastGeneratedMonth, mine) !== r.lastGeneratedMonth
      ? { ...r, lastGeneratedMonth: mine }
      : r
  })
}

// The confirmation shown before a restore, in words that say what happens.
// Restore writes records back; it does not know what was deleted since, so
// anything deleted after the backup was made comes back.
export function restoreWarning(backup) {
  const when = backup?.exportedAt?.slice(0, 10) || 'this backup'
  const entries = Object.entries(backup?.collections || {}).filter(([, records]) => records.length > 0)
  const total = entries.reduce((s, [, records]) => s + records.length, 0)
  const breakdown = entries.map(([name, records]) => `${name}: ${records.length}`).join('\n')
  return (
    `Restore ${total} records from ${when}?\n\n` +
    `${breakdown || 'No transaction records'}\nSettings: ${backup?.settings ? 'included' : 'unchanged'}\n\n` +
    `⚠️ Anything you deleted after ${when} will come back if it is in this backup.\n\n` +
    'Records in both are overwritten with the backup’s version; records added since are kept. ' +
    '"Salary logged" and other month markers keep whichever month is later. ' +
    'Download a current backup first if you need to keep things as they are now. ' +
    'If the connection fails, some records may already be restored; retry the same file.'
  )
}

// Returns total record count restored. Records existing under the same id
// are overwritten with the backup's version; everything else is untouched.
export async function applyBackup(uid, backup) {
  validateBackup(backup)
  let restored = 0
  let current = ''
  try {
    for (const name of COLLECTIONS) {
      let records = (backup.collections[name] || []).map(deserializeRecord)
      if (records.length > 0) {
        current = name
        if (name === 'recurring') records = keepLaterRecurring(records, await currentOrEmpty(uid, name))
        restored += await restoreRecords(uid, name, records)
      }
    }
    if (backup.settings) {
      current = 'settings'
      await saveSettings(uid, keepLaterMarkers(deserializeRecord(backup.settings), await currentSettings(uid)))
    }
  } catch {
    // A collection may itself span several commits. Do not imply that a
    // failed restore rolled back earlier writes, or that the count is exact.
    throw new Error(`Restore stopped at ${current}. Some records may already be restored. Check your connection and retry the same backup; matching record IDs prevent duplicates.`)
  }
  return restored
}

// The account's settings now; null when they cannot be read (markers then stay
// untouched), {} when there are none yet.
async function currentSettings(uid) {
  try {
    return (await fetchSettingsOnce(uid)) ?? {}
  } catch {
    return null
  }
}

// The account's current copy of a collection, or nothing if it cannot be read.
async function currentOrEmpty(uid, name) {
  try {
    return (await fetchCollectionOnce(uid, name)) || []
  } catch {
    return []
  }
}

// Is it time to ask for a backup? Null, or { never, days } once a month has
// passed since the last one. A new account with next to nothing in it is left
// alone.
export const BACKUP_EVERY_DAYS = 30
const WORTH_KEEPING = 10
export function backupDue(lastBackupAt, records, now = new Date()) {
  const last = lastBackupAt ? new Date(lastBackupAt) : null
  if (!last || Number.isNaN(last.getTime())) return records >= WORTH_KEEPING ? { never: true, days: null } : null
  const days = Math.floor((now - last) / 86400000)
  return days >= BACKUP_EVERY_DAYS ? { never: false, days } : null
}

// Makes the file, hands it over and remembers when. The date is not waited for:
// the file is what matters, and offline that write would never answer.
export async function saveBackupNow(uid) {
  const backup = await buildBackup(uid)
  downloadBackup(backup)
  Promise.resolve(saveSettings(uid, { lastBackupAt: backup.exportedAt })).catch(() => {})
}

export function downloadBackup(backup) {
  const stamp = backup.exportedAt.slice(0, 10)
  const blob = new Blob([JSON.stringify(backup, null, 1)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `mvs-backup-${stamp}.json`
  // In the DOM before the click and revoked a beat after it, because a
  // detached anchor is ignored by Firefox and revoking in the same tick
  // cancels the download on iOS Safari — which is where this app actually
  // runs. A backup that silently doesn't save is worse than no backup button.
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  setTimeout(() => {
    URL.revokeObjectURL(url)
    a.remove()
  }, 1000)
}
