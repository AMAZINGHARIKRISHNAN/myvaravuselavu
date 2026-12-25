import { toDate } from './format'
import { sourceCountry } from './currencyAudit'
import { countryOf } from './money'

// Excel only reads a CSV as UTF-8 when it starts with this mark; without it
// Japanese store names open as mojibake. Imports strip it again.
const BOM = '﻿'

// Formula injection guard. A cell like "=HYPERLINK(...)" runs when the file
// opens in Excel/Sheets; a leading apostrophe makes it plain text.
//
// "-" is only dangerous when a formula follows it ("-2+3+cmd|..."), so a note
// such as "- paid back" or a "-500" stays as typed. The apostrophe is removed
// again on import (see unguard), so an export→import round trip is exact.
const FORMULA_START = /^[=+@\t\r]/
const RISKY_DASH = /^-.*[=+@|(!;]/
export function guardCell(value) {
  if (typeof value !== 'string') return value
  return FORMULA_START.test(value) || RISKY_DASH.test(value) ? `'${value}` : value
}

const unguard = (text) => (/^'[=+@\t\r-]/.test(text) ? text.slice(1) : text)

// The CSV text itself, BOM first. Split from downloadCsv so it can be tested.
export function toCsv(rows, columns) {
  const header = columns.map((c) => c.label).join(',')
  const body = rows
    .map((row) =>
      columns
        .map((c) => {
          const escaped = String(guardCell(c.value(row)) ?? '').replace(/"/g, '""')
          return /[,"\n\r]/.test(escaped) ? `"${escaped}"` : escaped
        })
        .join(',')
    )
    .join('\n')
  return `${BOM}${header}\n${body}`
}

export function downloadCsv(filename, rows, columns) {
  const blob = new Blob([toCsv(rows, columns)], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  // Revoke on the next tick: some browsers abort the download if the object
  // URL disappears in the same task as the click.
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

// LOCAL date, not toISOString (UTC): a 8am JST expense is "today" to the
// user, but in UTC it's still yesterday — exports must not shift the day.
export function formatDateForCsv(record) {
  const date = toDate(record.date)
  if (!date) return ''
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

// Date parser for imports. `new Date('not a date')` yields an Invalid Date,
// which Firestore refuses to write — one typo in one row would otherwise abort
// the whole import (and leave earlier batches half-written). Returning null
// lets the row mapper drop just that row.
export function parseCsvDate(value) {
  const text = String(value ?? '').trim()
  if (!text) return null
  // Plain YYYY-MM-DD is parsed as UTC midnight by Date, which lands on the
  // previous day east of Greenwich — read it as a local date instead.
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  const date = iso
    ? new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]))
    : new Date(text)
  return Number.isNaN(date.getTime()) ? null : date
}

// Parses CSV text (handles quoted fields) into an array of row objects keyed by header label.
//
// A leading BOM ("CSV UTF-8" from Excel) is dropped: left in, it glued itself
// to the first header, so `row.Date` never existed and every row was skipped.
export function parseCsv(input) {
  const text = String(input ?? '').replace(/^﻿/, '')
  const rows = []
  let row = []
  let field = ''
  let inQuotes = false

  const pushField = () => {
    row.push(field)
    field = ''
  }
  const pushRow = () => {
    pushField()
    rows.push(row)
    row = []
  }

  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (inQuotes) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"'
        i++
      } else if (char === '"') {
        inQuotes = false
      } else {
        field += char
      }
    } else if (char === '"') {
      inQuotes = true
    } else if (char === ',') {
      pushField()
    } else if (char === '\n') {
      pushRow()
    } else if (char !== '\r') {
      field += char
    }
  }
  if (field || row.length) pushRow()

  const [header, ...body] = rows.filter((r) => r.length > 1 || r[0] !== '')
  if (!header) return []

  const keys = header.map((h) => h.trim())
  return body.map((cols) => Object.fromEntries(keys.map((h, i) => [h, unguard(cols[i] ?? '')])))
}

// A number column that may legitimately hold 0. `parseFloat(x) || fallback`
// turned a real 0 into the fallback — a "Due 0" gift came back as a debt.
// Only an empty or unreadable cell falls back.
export function csvNumber(value, fallback = null) {
  const text = String(value ?? '').trim()
  if (text === '') return fallback
  const n = parseFloat(text)
  return Number.isFinite(n) ? n : fallback
}

// One imported CSV row → an expense record.
//
// The payment method decides the currency. A CSV carries a free `Country`
// column, and trusting it made import the last remaining way to create a record
// whose currency disagrees with the account it names: a row of
// `Country=IN, Payment Method=MUFJ` produced a rupee expense filed against a
// yen account, which then subtracted ¥ from it at face value.
//
// Every other write path in the app already derives currency from the method
// (see money.js and currencyAudit.js). Import now does the same, so a spreadsheet
// cannot introduce what the entry forms refuse.
//
// The Country column is still read — but only as the FALLBACK, for the one case
// where the method genuinely does not determine currency: cash, or a method the
// app no longer recognises.
export function expenseFromCsvRow(row, accounts = [], { normalizeStore = (s) => s || '' } = {}) {
  const amount = parseFloat(row.Amount)
  const date = parseCsvDate(row.Date)
  if (!amount || !date) return null

  const paymentMethod = row['Payment Method'] || 'Cash'
  const fixed = sourceCountry(paymentMethod, accounts)

  return {
    amount,
    category: row.Category || 'Other',
    country: fixed || row.Country || 'JP',
    paymentMethod,
    store: normalizeStore(row.Store),
    fromPlace: row.From || '',
    toPlace: row.To || '',
    note: row.Note || '',
    date,
  }
}

// ---- Column sets that survive their own import ----------------------------
//
// Each export below is paired with the mapper that reads it back, so a record
// exported and re-imported comes back the same. Exports used to drop fields
// their importers needed: income lost its account and currency (rupee income
// came back as yen), transfers lost the account they left from.

const countryColumn = (value) => (value === 'IN' ? 'IN' : value === 'JP' ? 'JP' : null)

export const EXPENSE_CSV_COLUMNS = [
  { label: 'Date', value: formatDateForCsv },
  { label: 'Amount', value: (r) => r.amount },
  { label: 'Category', value: (r) => r.category },
  // The currency the app actually counts it in, not a stored field that may
  // predate the card-decides rule.
  { label: 'Country', value: (r) => countryOf(r) },
  { label: 'Payment Method', value: (r) => r.paymentMethod },
  { label: 'Store', value: (r) => r.store },
  { label: 'From', value: (r) => r.fromPlace },
  { label: 'To', value: (r) => r.toPlace },
  { label: 'Note', value: (r) => r.note },
]

export const INCOME_CSV_COLUMNS = [
  { label: 'Date', value: formatDateForCsv },
  { label: 'Amount', value: (r) => r.amount },
  { label: 'Source', value: (r) => r.source },
  { label: 'Gross', value: (r) => r.gross },
  { label: 'Net', value: (r) => r.net },
  { label: 'Account', value: (r) => r.account || '' },
  { label: 'Country', value: (r) => countryOf(r) },
  { label: 'Note', value: (r) => r.note },
]

// The account decides the currency, as it does for expenses; the Country
// column only speaks for cash or an account the app no longer has.
export function incomeFromCsvRow(row, accounts = []) {
  const amount = parseFloat(row.Amount)
  const date = parseCsvDate(row.Date)
  if (!amount || !date) return null
  const account = (row.Account || '').trim() || null
  return {
    amount,
    source: row.Source || 'Salary',
    gross: csvNumber(row.Gross),
    net: csvNumber(row.Net),
    account,
    country: sourceCountry(account, accounts) || countryColumn(row.Country) || 'JP',
    note: row.Note || '',
    date,
  }
}

export const TRANSFER_CSV_COLUMNS = [
  { label: 'Date', value: formatDateForCsv },
  { label: 'Amount Sent', value: (r) => r.amountSent },
  { label: 'Amount Received', value: (r) => r.amountReceived },
  { label: 'Exchange Rate', value: (r) => r.exchangeRate },
  { label: 'Fee', value: (r) => r.fee },
  { label: 'Recipient', value: (r) => r.recipient },
  { label: 'Bank/UPI', value: (r) => r.recipientDetails },
  { label: 'Method', value: (r) => r.method },
  { label: 'From Account', value: (r) => r.fromAccount || '' },
  { label: 'To Account', value: (r) => r.toAccount || '' },
  { label: 'Note', value: (r) => r.note },
]

export function transferFromCsvRow(row) {
  const sent = parseFloat(row['Amount Sent'])
  const received = parseFloat(row['Amount Received'])
  const date = parseCsvDate(row.Date)
  if (!sent || !received || !date) return null
  return {
    amountSent: sent,
    amountReceived: received,
    exchangeRate: csvNumber(row['Exchange Rate']) || received / sent,
    fee: csvNumber(row.Fee, 0),
    date,
    recipient: row.Recipient || 'Parents',
    recipientDetails: row['Bank/UPI'] || '',
    method: row.Method || 'Wise',
    fromAccount: row['From Account'] || null,
    toAccount: row['To Account'] || null,
    note: row.Note || '',
  }
}

export const FRIEND_CSV_COLUMNS = [
  { label: 'Date', value: formatDateForCsv },
  { label: 'Item', value: (r) => r.item },
  { label: 'Friend', value: (r) => r.friend },
  { label: 'Currency', value: (r) => r.country || 'JP' },
  { label: 'Cost', value: (r) => r.cost },
  { label: 'Paid', value: (r) => r.paid },
  { label: 'Due', value: (r) => r.due },
  { label: 'Received', value: (r) => r.received },
  { label: 'Closed', value: (r) => (r.closed ? 'yes' : '') }, // closed-as-final flag survives export/import
  { label: 'Store', value: (r) => r.store || '' },
  { label: 'Note', value: (r) => r.note },
]

// Paid/Due/Received keep a real 0: "Due 0" is a gift, and reading it back as
// the full cost turned it into a debt.
export function friendFromCsvRow(row) {
  const cost = csvNumber(row.Cost)
  const date = parseCsvDate(row.Date)
  if (!cost || !row.Item || !date) return null
  return {
    item: row.Item,
    friend: row.Friend || 'Unknown',
    country: row.Currency === 'IN' ? 'IN' : 'JP',
    cost,
    paid: csvNumber(row.Paid, cost),
    due: csvNumber(row.Due, cost),
    received: csvNumber(row.Received, 0),
    closed: row.Closed === 'yes',
    store: row.Store || '',
    date,
    note: row.Note || '',
  }
}

// ---- Import as outbox writes ------------------------------------------------
//
// An import is many records, so it goes in commits that each stay whole (the
// write layer refuses more than 500 at once). Each chunk becomes ONE outbox
// item: it lands on the phone at once and uploads in the background.
export const IMPORT_CHUNK = 400

export function importOpChunks(name, records = [], size = IMPORT_CHUNK) {
  const chunks = []
  for (let i = 0; i < records.length; i += size) {
    chunks.push(records.slice(i, i + size).map((data) => ({ op: 'set', name, data })))
  }
  return chunks
}
