import { describe, it, expect } from 'vitest'
import { accountBalance, cutoffFor, ignoredBeforeCutoff } from './balances'
import { buildHistory } from './wallet'

// A bank balance is a reconcile point exactly like a card's "set exact
// balance" or a cash count: it already contains everything before the moment
// it was taken. Rounding it back to midnight deducted that morning's spending
// a second time.
describe('the opening balance cutoff is the moment it was stored', () => {
  const morning = new Date(2026, 7, 10, 8, 15)
  const evening = new Date(2026, 7, 10, 21, 0)
  const coffee = { id: 'e', amount: 450, paymentMethod: 'MUFJ', date: morning }

  it('a balance typed in the evening does not deduct that morning again', () => {
    const account = { label: 'MUFJ', country: 'JP', openingBalance: 100000, openingBalanceAt: evening }
    expect(accountBalance(account, { expenses: [coffee] })).toBe(100000)
    expect(ignoredBeforeCutoff(account, { expenses: [coffee] }).count).toBe(1)
  })

  it('spending after it still counts', () => {
    const account = { label: 'MUFJ', country: 'JP', openingBalance: 100000, openingBalanceAt: morning }
    const later = { ...coffee, date: evening }
    expect(accountBalance(account, { expenses: [later] })).toBe(99550)
  })

  it('a day picked in Settings is stored as midnight, so the whole day counts', () => {
    const account = { label: 'MUFJ', country: 'JP', openingBalance: 100000, openingBalanceAt: new Date(2026, 7, 10) }
    expect(accountBalance(account, { expenses: [coffee] })).toBe(99550)
  })

  it('reads an ISO string as well as a Date, and survives garbage', () => {
    expect(cutoffFor({ openingBalanceAt: evening.toISOString() }).getTime()).toBe(evening.getTime())
    expect(cutoffFor({ openingBalanceAt: 'nonsense' }).getTime()).toBe(0)
    expect(cutoffFor({}).getTime()).toBe(0)
  })

  it('the history sheet, cut at the same moment, still explains the balance', () => {
    const account = { label: 'MUFJ', country: 'JP', openingBalance: 100000, openingBalanceAt: evening }
    const data = { expenses: [coffee, { id: 'e2', amount: 300, paymentMethod: 'MUFJ', date: new Date(2026, 7, 11, 9) }] }
    const since = cutoffFor(account)
    const rows = buildHistory('MUFJ', { ...data, country: 'JP' }).filter((r) => r.date >= since)
    expect(account.openingBalance + rows.reduce((s, r) => s + r.amount, 0)).toBe(accountBalance(account, data))
  })
})

// amountSent is in the currency it left. ICICI → MUFJ used to credit MUFJ with
// the rupee figure, as yen.
describe('a transfer from India into a Japanese account', () => {
  const accounts = [
    { label: 'ICICI', country: 'IN', openingBalance: 100000 },
    { label: 'MUFJ', country: 'JP', openingBalance: 0 },
  ]
  const back = {
    id: 't',
    amountSent: 30000,
    amountReceived: 52000,
    fromAccount: 'ICICI',
    toAccount: 'MUFJ',
    date: new Date(2026, 7, 10, 12),
  }

  it('credits the yen that arrived and debits the rupees that left', () => {
    expect(accountBalance(accounts[1], { transfers: [back] }, accounts)).toBe(52000)
    expect(accountBalance(accounts[0], { transfers: [back] }, accounts)).toBe(70000)
  })

  it('also when the record names its own source currency', () => {
    expect(accountBalance(accounts[1], { transfers: [{ ...back, fromCountry: 'IN' }] }, [])).toBe(52000)
  })

  it('an account saved without a country is yen, not an Indian destination', () => {
    const plain = { label: 'Old', openingBalance: 0 }
    const jpToJp = { id: 'u', amountSent: 5000, fromAccount: 'MUFJ', toAccount: 'Old', date: back.date }
    expect(accountBalance(plain, { transfers: [jpToJp] }, [...accounts, plain])).toBe(5000)
  })
})
