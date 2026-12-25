import { NON_ACCOUNT_PAYMENT_METHODS, methodCountry } from './constants'

// Logging from an iPhone Shortcut without opening the app.
//
// The Shortcut asks for three things: amount, product and payment mode. It
// sends them straight to the database, into users/{uid}/shortcutInbox, using
// Firestore's public REST address. There is no login inside a Shortcut, so the
// database rules accept an inbox entry only when it carries the private key
// saved in your settings (see firestore.rules).
//
// The next time the app opens, on any device, each inbox entry becomes a
// normal expense under 'Other', marked needsCategory so History can point it
// out. The expense id is derived from the inbox id, so two devices importing
// the same entry at once write the same expense, never two.

export const INBOX = 'shortcutInbox'
export const SHORTCUT_CATEGORY = 'Other'

// 32 random bytes as hex: 64 characters, far beyond guessing.
export function makeShortcutKey(random = (bytes) => crypto.getRandomValues(bytes)) {
  return Array.from(random(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('')
}

const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ')

// What you typed in the Shortcut, matched to one of your payment methods.
// Exact first ("rakuten debit"), then a unique start ("rakuten"), then a
// unique part ("debit" only if one method has it). Anything else is kept as
// typed and flagged, because a wrong guess would move the wrong balance.
export function matchPayment(typed, accounts = []) {
  const methods = [...accounts.map((a) => a.label), ...NON_ACCOUNT_PAYMENT_METHODS]
  const want = norm(typed)
  if (!want) return { method: '', matched: false }
  const exact = methods.find((m) => norm(m) === want)
  if (exact) return { method: exact, matched: true }
  const starts = methods.filter((m) => norm(m).startsWith(want))
  if (starts.length === 1) return { method: starts[0], matched: true }
  const contains = methods.filter((m) => norm(m).includes(want))
  if (contains.length === 1) return { method: contains[0], matched: true }
  return { method: String(typed).trim().slice(0, 60), matched: false }
}

const toDateValue = (at) => {
  if (!at) return null
  if (typeof at.toDate === 'function') return at.toDate()
  const d = at instanceof Date ? at : new Date(at)
  return Number.isNaN(d.getTime()) ? null : d
}

// One inbox entry as the expense it becomes.
export function inboxToExpense(entry, accounts = [], now = new Date()) {
  const { method, matched } = matchPayment(entry.payment, accounts)
  const country =
    methodCountry(method) || accounts.find((a) => a.label === method)?.country || 'JP'
  return {
    amount: Number(entry.amount),
    category: SHORTCUT_CATEGORY,
    country,
    paymentMethod: method,
    store: '',
    fromPlace: '',
    toPlace: '',
    note: String(entry.item || '').trim().slice(0, 200),
    date: toDateValue(entry.at) || now,
    source: 'shortcut',
    needsCategory: true,
    ...(matched ? {} : { paymentUnmatched: true }),
  }
}

// The two writes that import one entry, as a single commit: create the
// expense and remove the inbox entry. Together or not at all.
export const importOps = (entry, accounts, now) => [
  { op: 'set', name: 'expenses', id: `sc-${entry.id}`, data: inboxToExpense(entry, accounts, now) },
  { op: 'delete', name: INBOX, id: entry.id },
]

// What the Shortcut needs, ready to copy. The body is Firestore's REST format,
// where every value says its own type. The three words in capitals are where
// the Shortcut's answers and the current date go.
export function shortcutSetup({ projectId, apiKey, uid, key }) {
  const url =
    `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/` +
    `users/${uid}/${INBOX}?key=${apiKey}`
  const body = [
    '{"fields":{',
    '"amount":{"doubleValue":AMOUNT},',
    '"item":{"stringValue":"PRODUCT"},',
    '"payment":{"stringValue":"PAYMENT"},',
    '"at":{"timestampValue":"DATE"},',
    `"key":{"stringValue":"${key}"}`,
    '}}',
  ].join('')
  return { url, body }
}
