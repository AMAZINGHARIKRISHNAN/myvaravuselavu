import { describe, it, expect } from 'vitest'
import { historyPlaces, placeMonth, placeName, unlinked } from './accountView'
import { accountBalance } from './balances'

// Made-up figures only.
const day = (m, d) => new Date(2026, m - 1, d, 12)
const accounts = [
  { id: 'a', label: 'MUFG', country: 'JP', openingBalance: 100000, openingBalanceAt: day(10, 1).toISOString() },
  { id: 'p', label: 'PayPay', country: 'JP' },
  { id: 'i', label: 'SBI India', country: 'IN' },
]
const mufg = { key: 'account:MUFG', label: 'MUFG', country: 'JP', kind: 'account' }
const nov = { from: new Date(2026, 10, 1), to: new Date(2026, 11, 1) }
const data = {
  expenses: [
    { id: 'e1', amount: 3000, paymentMethod: 'MUFG', store: 'Lawson', category: 'Food', date: day(10, 20) },
    { id: 'e2', amount: 1200, paymentMethod: 'MUFG', store: 'Aeon', category: 'Food', date: day(11, 5) },
    { id: 'e3', amount: 800, paymentMethod: 'PayPay', store: 'Doutor', category: 'Snacks', date: day(11, 6) },
    { id: 'e4', amount: 500, paymentMethod: 'MUFG', category: 'Bills', note: 'Phone', date: day(12, 2) },
  ],
  income: [{ id: 'i1', amount: 250000, source: 'Salary', account: 'MUFG', date: day(11, 25) }],
  accountEntries: [
    { id: 'm1', moveId: 'mv', direction: 'debit', account: 'MUFG', amount: 5000, reason: 'Moved to PayPay', date: day(11, 10) },
    { id: 'm2', moveId: 'mv', direction: 'credit', account: 'PayPay', amount: 5000, reason: 'Moved from MUFG', date: day(11, 10) },
  ],
}

describe('placeMonth', () => {
  it('shows only that account, only that month, and how the month adds up', () => {
    const month = placeMonth(mufg, { data, accounts, ...nov })
    expect(month.rows.map((r) => [r.label, r.amount])).toEqual([
      ['Salary', 250000],
      ['Moved to PayPay', -5000],
      ['Aeon', -1200],
    ])
    expect(month.rows[2].detail).toBe('Food')
    expect(month).toMatchObject({ moneyIn: 250000, moneyOut: 6200, start: 97000, end: 340800 })
    expect(month.start + month.moneyIn - month.moneyOut).toBe(month.end)
  })

  it('ends where the Wallet balance is, over all time', () => {
    const all = placeMonth(mufg, { data, accounts })
    expect(all.end).toBe(accountBalance(accounts[0], data, accounts))
  })

  it('says nothing about the balance of an account never set, or of cash', () => {
    const paypay = placeMonth({ key: 'account:PayPay', label: 'PayPay', country: 'JP', kind: 'account' }, { data, accounts, ...nov })
    expect(paypay).toMatchObject({ start: null, end: null, moneyIn: 5000, moneyOut: 800 })
    const cash = placeMonth({ key: 'cash:JP', label: 'Cash', country: 'JP', kind: 'cash' }, { data, accounts, ...nov })
    expect(cash.start).toBeNull()
  })
})

describe('historyPlaces', () => {
  it('lists the accounts, cash and the cards, and a company card once used', () => {
    const labels = (expenses) => historyPlaces(accounts, expenses).map(placeName)
    expect(labels([])).toEqual(['MUFG', 'PayPay', 'SBI India', 'Cash', 'Cash ₹', 'Pasmo', 'nimoca'])
    expect(labels([{ paymentMethod: 'Edenred' }])).toContain('Edenred')
  })
})

describe('unlinked', () => {
  it('finds the money no balance shows, and why', () => {
    const loose = unlinked({
      expenses: [
        { id: 'a', amount: 100, category: 'Food', date: day(11, 2) },
        { id: 'b', amount: 200, paymentMethod: 'UPI', country: 'IN', date: day(11, 3) },
        { id: 'c', amount: 300, paymentMethod: 'Credit card', date: day(11, 4) },
        { id: 'd', amount: 400, paymentMethod: 'MUFG', date: day(11, 5) },
        { id: 'e', amount: 500, paymentMethod: 'Cash', date: day(11, 6) },
        { id: 'f', amount: 600, groupEntryId: 'g', date: day(11, 7) }, // a friend paid
        { id: 'g', amount: 700, date: day(10, 7) }, // another month
      ],
      income: [
        { id: 'h', amount: 9000, source: 'Salary', date: day(11, 25) },
        { id: 'j', amount: 1000, account: 'MUFG', date: day(11, 26) },
      ],
      transfers: [
        { id: 'k', amountSent: 50000, date: day(11, 27) },
        { id: 'l', amountSent: 50000, fromAccount: 'MUFG', date: day(11, 28) },
      ],
    }, accounts, nov)
    expect(loose.map((r) => [r.id, r.why])).toEqual([
      ['t-k', 'No account it left from'],
      ['i-h', 'No account it landed in'],
      ['e-c', '“Credit card” is not in your Wallet'],
      ['e-b', '“UPI” holds no money'],
      ['e-a', 'No card or account'],
    ])
  })
})
