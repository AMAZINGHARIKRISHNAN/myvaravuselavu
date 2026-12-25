// Reading a bank's CSV file, on this device only. Nothing here talks to the
// network.
//
// The columns, in order (MUFG's layout):
//   date, type, description, money out, money in, balance, memo,
//   uncleared flag, in/out type
// Dates are plain calendar days ("2026/1/5" becomes "2026-01-05"): no clock,
// no time zone.

export class BankFileError extends Error {
  constructor(message, detail = {}) {
    super(message)
    this.name = 'BankFileError'
    Object.assign(this, detail)
  }
}

// ---- Encoding ----------------------------------------------------------------

// UTF-8 when the bytes are valid UTF-8, otherwise Shift-JIS (CP932), which is
// what Japanese banks export. Text that is only ASCII reads the same in both.
export function decodeBankFile(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const bom = data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bom ? data.subarray(3) : data), encoding: 'UTF-8' }
  } catch {
    // Not UTF-8.
  }
  try {
    return { text: new TextDecoder('shift_jis', { fatal: true }).decode(data), encoding: 'Shift-JIS' }
  } catch {
    throw new BankFileError('This file is neither UTF-8 nor Shift-JIS text. Download the CSV from the bank again.')
  }
}

// ---- CSV ---------------------------------------------------------------------

// Cells of every line, with quoted cells ("1,000", or a line break inside
// quotes) kept whole.
export function csvCells(text) {
  const lines = []
  let row = []
  let cell = ''
  let quoted = false
  const src = String(text).replace(/\r\n?/g, '\n')
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"'
        i++
      } else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') {
      row.push(cell)
      cell = ''
    } else if (ch === '\n') {
      row.push(cell)
      lines.push(row)
      row = []
      cell = ''
    } else cell += ch
  }
  if (cell !== '' || row.length) {
    row.push(cell)
    lines.push(row)
  }
  return lines.filter((r) => r.some((c) => c.trim() !== ''))
}

// ---- Cleaning ----------------------------------------------------------------

const DASHES = /[\u002d\u2010-\u2015\u2212\uff0d\uff70]/g

// Full-width letters and digits and half-width kana become the usual kind.
// The original text is always kept beside it.
export const cleanText = (text) => String(text ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim()

// The row type as a key: banks print "カ－ド" with a full-width hyphen where
// the long-vowel mark belongs, so every dash becomes that mark and spaces go.
export const typeKey = (type) => cleanText(type).replace(DASHES, 'ー').replace(/\s+/g, '').toUpperCase()

// Only a balance may be below zero (an overdraft).
const amount = (cell, rowNumber, name, signed = false) => {
  const s = cleanText(cell).replace(/[,¥円\s]/g, '')
  if (s === '') return 0
  if (!(signed ? /^-?\d+$/ : /^\d+$/).test(s)) throw new BankFileError(`Row ${rowNumber}: “${cell}” in the ${name} column is not an amount.`, { rowNumber })
  return Number(s)
}

const day = (cell, rowNumber) => {
  const m = /^(\d{4})[/\-.年](\d{1,2})[/\-.月](\d{1,2})日?$/.exec(cleanText(cell))
  const [y, mo, d] = m ? [Number(m[1]), Number(m[2]), Number(m[3])] : []
  const real = m && mo >= 1 && mo <= 12 && d >= 1 && d <= new Date(Date.UTC(y, mo, 0)).getUTCDate()
  if (!real) throw new BankFileError(`Row ${rowNumber}: “${cell}” is not a date.`, { rowNumber })
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

const looksLikeDate = (cell) => /^\d{4}[/\-.年]\d{1,2}[/\-.月]\d{1,2}/.test(cleanText(cell))

// ---- Rows --------------------------------------------------------------------

const brokenAt = (rows) => {
  for (let i = 1; i < rows.length; i++) {
    const expected = rows[i - 1].balance - rows[i].out + rows[i].in
    if (expected !== rows[i].balance) return { index: i, expected }
  }
  return null
}

// Rows oldest first, each checked against the one before:
//   previous balance - money out + money in = balance
// Any row that breaks this stops the import: a BankFileError names the row,
// and nothing is returned to import.
export function parseBankCsv(text) {
  const lines = csvCells(text)
  const body = lines.length && !looksLikeDate(lines[0][0]) ? lines.slice(1) : lines
  const offset = lines.length - body.length
  if (body.length === 0) throw new BankFileError('This file has no rows.')

  let rows = body.map((cells, i) => {
    const rowNumber = i + 1 + offset
    if (cells.length < 6) throw new BankFileError(`Row ${rowNumber} has ${cells.length} columns. A bank file has 9: date, type, description, money out, money in, balance, memo, uncleared, in/out.`, { rowNumber })
    const out = amount(cells[3], rowNumber, 'money out')
    const inn = amount(cells[4], rowNumber, 'money in')
    if (out > 0 && inn > 0) throw new BankFileError(`Row ${rowNumber} has money both out and in.`, { rowNumber })
    if (cleanText(cells[5]) === '') throw new BankFileError(`Row ${rowNumber} has no balance.`, { rowNumber })
    return {
      rowNumber,
      date: day(cells[0], rowNumber),
      typeRaw: cells[1] ?? '',
      type: typeKey(cells[1]),
      descRaw: cells[2] ?? '',
      out,
      in: inn,
      balance: amount(cells[5], rowNumber, 'balance', true),
      memo: cells[6] ?? '',
      uncleared: cleanText(cells[7]) !== '',
      inOut: cleanText(cells[8]),
    }
  })

  // Banks export oldest first; some newest first. Whichever order makes the
  // balances follow on is the real one.
  let broken = brokenAt(rows)
  if (broken) {
    const reversed = [...rows].reverse()
    if (!brokenAt(reversed)) {
      rows = reversed
      broken = null
    }
  }
  if (broken) {
    const row = rows[broken.index]
    throw new BankFileError(
      `Row ${row.rowNumber} does not add up: the balance should be ${broken.expected.toLocaleString('en-US')} but the file says ${row.balance.toLocaleString('en-US')}. Nothing was imported.`,
      { rowNumber: row.rowNumber, row, expected: broken.expected }
    )
  }
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].date < rows[i - 1].date) throw new BankFileError(`Row ${rows[i].rowNumber} is dated before the row above it. Nothing was imported.`, { rowNumber: rows[i].rowNumber, row: rows[i] })
  }

  return rows.map((r, seq) => {
    const { name, ref } = splitReference(r)
    return { ...r, seq, name, ref, signed: r.in - r.out }
  })
}

// A debit card row starts with a 6-digit number: the reference. It is kept
// apart, and the rest is the shop.
export function splitReference(row) {
  const desc = cleanText(row.descRaw)
  const m = row.type.startsWith('デビット') ? /^(\d{6})\s*(.*)$/.exec(desc) : null
  return m ? { ref: m[1], name: m[2].trim() } : { ref: null, name: desc }
}

// ---- Fingerprints ------------------------------------------------------------

const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('')

// One id per bank row: account + date + type + original description + money
// out + money in + balance. The balance is in it because two real purchases
// can share a day, a shop and an amount; their balances never match. The same
// row in another file (or the same file again) always gets the same id.
export async function fingerprints(account, rows) {
  const seen = new Map()
  const out = []
  for (const r of rows) {
    const base = [account, r.date, r.typeRaw, r.descRaw, r.out, r.in, r.balance].join('\u001f')
    const digest = hex(await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(base))).slice(0, 32)
    // Only two rows that move no money can be identical in every column.
    const n = seen.get(digest) || 0
    seen.set(digest, n + 1)
    out.push({ ...r, fp: n ? `${digest}-${n}` : digest })
  }
  return out
}

// Decode, read, check and fingerprint a picked file.
export async function readBankFile(bytes, account) {
  const { text, encoding } = decodeBankFile(bytes)
  const rows = await fingerprints(account, parseBankCsv(text))
  return { encoding, rows, from: rows[0].date, to: rows.at(-1).date, finalBalance: rows.at(-1).balance }
}
