import { describe, it, expect } from 'vitest'
import {
  EXPENSE_CSV_COLUMNS,
  FRIEND_CSV_COLUMNS,
  INCOME_CSV_COLUMNS,
  TRANSFER_CSV_COLUMNS,
  expenseFromCsvRow,
  friendFromCsvRow,
  guardCell,
  importOpChunks,
  incomeFromCsvRow,
  parseCsv,
  toCsv,
  transferFromCsvRow,
} from './csv'
import { currencyMismatches } from './currencyAudit'

describe('parseCsv', () => {
  it('parses a simple header + rows', () => {
    const rows = parseCsv('Date,Amount,Note\n2026-01-05,450,coffee\n2026-01-06,1200,lunch')
    expect(rows).toEqual([
      { Date: '2026-01-05', Amount: '450', Note: 'coffee' },
      { Date: '2026-01-06', Amount: '1200', Note: 'lunch' },
    ])
  })

  it('handles quoted fields containing commas and newlines', () => {
    const rows = parseCsv('Note,Amount\n"lunch, with team",1200\n"line1\nline2",300')
    expect(rows[0].Note).toBe('lunch, with team')
    expect(rows[1].Note).toBe('line1\nline2')
  })

  it('unescapes doubled quotes', () => {
    const rows = parseCsv('Note\n"say ""hi"""')
    expect(rows[0].Note).toBe('say "hi"')
  })

  it('handles CRLF line endings', () => {
    const rows = parseCsv('A,B\r\n1,2\r\n3,4\r\n')
    expect(rows).toEqual([
      { A: '1', B: '2' },
      { A: '3', B: '4' },
    ])
  })

  it('fills missing trailing fields with empty strings', () => {
    const rows = parseCsv('A,B,C\n1,2')
    expect(rows[0]).toEqual({ A: '1', B: '2', C: '' })
  })

  it('returns empty array for empty input', () => {
    expect(parseCsv('')).toEqual([])
  })

  // Excel's "CSV UTF-8" starts with a BOM, which used to stick to the first
  // header — `row.Date` never existed and the import found zero rows.
  it('reads a file that starts with a byte-order mark', () => {
    const rows = parseCsv('﻿Date,Amount\n2026-01-05,450')
    expect(rows).toEqual([{ Date: '2026-01-05', Amount: '450' }])
  })
})

const ACCTS = [
  { id: '1', label: 'MUFJ', country: 'JP' },
  { id: '2', label: 'ICICI', country: 'IN' },
]
// Export with the real columns, then read the file back.
const roundTrip = (columns, records) => parseCsv(toCsv(records, columns))

describe('the formula guard', () => {
  it('still neutralises formulas', () => {
    expect(guardCell('=HYPERLINK("x")')).toBe(`'=HYPERLINK("x")`)
    expect(guardCell('+1+1')).toBe(`'+1+1`)
    expect(guardCell('@SUM(A1)')).toBe(`'@SUM(A1)`)
    expect(guardCell("-2+3+cmd|' /C calc'!A0")).toMatch(/^'/)
  })

  it('leaves ordinary text and negative numbers alone', () => {
    expect(guardCell('- paid back by Kenji')).toBe('- paid back by Kenji')
    expect(guardCell('-500')).toBe('-500')
    expect(guardCell(-500)).toBe(-500)
  })

  it('takes its apostrophe off again on import', () => {
    const [row] = roundTrip([{ label: 'Note', value: (r) => r.note }], [{ note: '=1+1' }])
    expect(row.Note).toBe('=1+1')
  })

  it('starts the file with a BOM so Excel reads Japanese text', () => {
    expect(toCsv([], [{ label: 'A', value: () => '' }]).charCodeAt(0)).toBe(0xfeff)
  })
})

describe('export → import gives the same record back', () => {
  const date = new Date(2026, 7, 15)

  it('keeps a rupee income in rupees, in its account', () => {
    const income = { amount: 8000, source: 'Group settle', account: 'ICICI', country: 'IN', gross: null, net: null, note: 'chai', date }
    const [row] = roundTrip(INCOME_CSV_COLUMNS, [income])
    expect(incomeFromCsvRow(row, ACCTS)).toMatchObject({ amount: 8000, account: 'ICICI', country: 'IN', note: 'chai' })
  })

  it('keeps rupee cash income in rupees', () => {
    const income = { amount: 500, source: 'Gift', account: 'Cash', country: 'IN', date }
    const [row] = roundTrip(INCOME_CSV_COLUMNS, [income])
    expect(incomeFromCsvRow(row, ACCTS)).toMatchObject({ account: 'Cash', country: 'IN' })
  })

  it('keeps the account a transfer left from', () => {
    const t = { amountSent: 100000, amountReceived: 55000, exchangeRate: 0.55, fee: 0, recipient: 'Parents', method: 'Wise', fromAccount: 'MUFJ', toAccount: null, note: '', date }
    const [row] = roundTrip(TRANSFER_CSV_COLUMNS, [t])
    expect(transferFromCsvRow(row)).toMatchObject({ fromAccount: 'MUFJ', toAccount: null, fee: 0, amountSent: 100000 })
  })

  // "Due 0" is a gift. Reading the 0 as "missing" turned it into a debt.
  it('keeps a gift a gift', () => {
    const gift = { item: 'Birthday cake', friend: 'Kenji', country: 'JP', cost: 3000, paid: 3000, due: 0, received: 0, date }
    const [row] = roundTrip(FRIEND_CSV_COLUMNS, [gift])
    expect(friendFromCsvRow(row)).toMatchObject({ cost: 3000, paid: 3000, due: 0, received: 0 })
  })

  it('keeps "nothing paid yet" as nothing', () => {
    const preorder = { item: 'Preorder', friend: 'Arun', cost: 5000, paid: 0, due: 5000, received: 0, date }
    const [row] = roundTrip(FRIEND_CSV_COLUMNS, [preorder])
    expect(friendFromCsvRow(row).paid).toBe(0)
  })

  it('still fills a genuinely empty cell from the cost', () => {
    expect(friendFromCsvRow({ Date: '2026-08-15', Item: 'x', Cost: '900', Paid: '', Due: '' })).toMatchObject({ paid: 900, due: 900 })
  })

  it('keeps a note that starts with a dash exactly as typed', () => {
    const e = { amount: 900, category: 'Food', paymentMethod: 'Cash', country: 'JP', note: '- split with Kenji', date }
    const [row] = roundTrip(EXPENSE_CSV_COLUMNS, [e])
    expect(expenseFromCsvRow(row, ACCTS).note).toBe('- split with Kenji')
  })

  it('keeps a Japanese store name', () => {
    const e = { amount: 900, category: 'Food', paymentMethod: 'Cash', country: 'JP', store: 'ローソン', date }
    const [row] = roundTrip(EXPENSE_CSV_COLUMNS, [e])
    expect(row.Store).toBe('ローソン')
  })
})

describe('importing as outbox writes', () => {
  it('splits a large import into whole commits under the 500 limit', () => {
    const chunks = importOpChunks('expenses', Array.from({ length: 950 }, (_, i) => ({ amount: i })))
    expect(chunks.map((c) => c.length)).toEqual([400, 400, 150])
    expect(chunks[0][0]).toEqual({ op: 'set', name: 'expenses', data: { amount: 0 } })
  })
})

// Import was the last way to create a currency mismatch. Every entry form
// derives currency from the payment method; a CSV was trusted to say it itself.
describe('expenseFromCsvRow — the method decides the currency', () => {
  const ACCOUNTS = [
    { id: '1', label: 'MUFJ', country: 'JP' },
    { id: '2', label: 'ICICI', country: 'IN' },
  ]
  const row = (extra) => ({ Amount: '900', Date: '2026-08-15', ...extra })

  // The exact row that used to produce a mismatch.
  it('overrules Country=IN on a yen account', () => {
    const r = expenseFromCsvRow(row({ Country: 'IN', 'Payment Method': 'MUFJ' }), ACCOUNTS)
    expect(r.country).toBe('JP')
    expect(r.paymentMethod).toBe('MUFJ')
  })

  it('overrules Country=JP on a rupee account', () => {
    expect(expenseFromCsvRow(row({ Country: 'JP', 'Payment Method': 'ICICI' }), ACCOUNTS).country).toBe('IN')
  })

  it('overrules the column for a fixed-currency card', () => {
    expect(expenseFromCsvRow(row({ Country: 'IN', 'Payment Method': 'Edenred' }), ACCOUNTS).country).toBe('JP')
    expect(expenseFromCsvRow(row({ Country: 'JP', 'Payment Method': 'UPI' }), ACCOUNTS).country).toBe('IN')
  })

  // Cash is the one method that genuinely holds both, so here the column is the
  // only thing that knows — and is therefore trusted.
  it('falls back to the Country column for cash', () => {
    expect(expenseFromCsvRow(row({ Country: 'IN', 'Payment Method': 'Cash' }), ACCOUNTS).country).toBe('IN')
    expect(expenseFromCsvRow(row({ Country: 'JP', 'Payment Method': 'Cash' }), ACCOUNTS).country).toBe('JP')
  })

  it('falls back for a method the app no longer knows', () => {
    expect(expenseFromCsvRow(row({ Country: 'IN', 'Payment Method': 'PayPay' }), ACCOUNTS).country).toBe('IN')
  })

  it('defaults to yen when the column is absent too', () => {
    expect(expenseFromCsvRow(row({ 'Payment Method': 'Cash' }), ACCOUNTS).country).toBe('JP')
  })

  it('defaults the method to Cash when the column is missing', () => {
    expect(expenseFromCsvRow(row({}), ACCOUNTS).paymentMethod).toBe('Cash')
  })

  it('skips a row with no amount or no date, as before', () => {
    expect(expenseFromCsvRow({ Date: '2026-08-15' }, ACCOUNTS)).toBe(null)
    expect(expenseFromCsvRow({ Amount: '900' }, ACCOUNTS)).toBe(null)
    expect(expenseFromCsvRow({ Amount: 'abc', Date: '2026-08-15' }, ACCOUNTS)).toBe(null)
  })

  it('carries the rest of the row through unchanged', () => {
    const r = expenseFromCsvRow(
      row({ Category: 'Food', Store: 'Lawson', From: 'A', To: 'B', Note: 'lunch', 'Payment Method': 'Cash' }),
      ACCOUNTS
    )
    expect(r).toMatchObject({ category: 'Food', fromPlace: 'A', toPlace: 'B', note: 'lunch', amount: 900 })
  })

  // A record whose country disagrees with its account is exactly what
  // currencyAudit flags — import must not be able to produce one.
  it('cannot produce a record the detector would flag', () => {
    for (const method of ['MUFJ', 'ICICI', 'Edenred', 'UPI']) {
      for (const column of ['JP', 'IN']) {
        const r = expenseFromCsvRow(row({ Country: column, 'Payment Method': method }), ACCOUNTS)
        expect(currencyMismatches({ expenses: [{ ...r, id: 'x' }] }, ACCOUNTS), `${method}/${column}`).toEqual([])
      }
    }
  })
})
