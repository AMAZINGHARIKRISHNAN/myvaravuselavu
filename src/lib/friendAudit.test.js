import { describe, it, expect } from 'vitest'
import { isUnfunded, unfundedPurchases, fundOps } from './friendLedger'

// The hole: a repayment credits an account, but nothing ever debited one when
// the money went out. Collect on such a row and the balance rises from money
// that never left.
describe('friend purchases nothing recorded the money leaving', () => {
  const LEDGER = [
    // Added from the Friends form — no linked expense, money never left.
    { id: 'a', friend: 'Kenji', item: 'Concert ticket', cost: 8000, paid: 8000, due: 8000, country: 'JP' },
    { id: 'b', friend: 'Arun', item: 'Groceries', cost: 3000, paid: 3000, due: 3000, country: 'JP' },
    { id: 'c', friend: 'Ravi', item: 'Medicine', cost: 1450, paid: 1450, due: 1450, country: 'IN' },
    // Created from the entry sheet, which writes both records and links them.
    { id: 'd', friend: 'Kenji', item: 'Lunch', cost: 1200, paid: 1200, due: 1200, country: 'JP', expenseId: 'e1' },
    // Nothing has left your pocket for this one yet.
    { id: 'e', friend: 'Arun', item: 'Preorder', cost: 5000, paid: 0, due: 5000, country: 'JP' },
  ]

  it('finds the rows with no money movement behind them', () => {
    const out = unfundedPurchases(LEDGER)
    expect(out.rows.map((r) => r.id)).toEqual(['a', 'b', 'c'])
    expect(out.count).toBe(3)
  })

  it('leaves a row the entry sheet created alone', () => {
    expect(isUnfunded(LEDGER.find((p) => p.id === 'd'))).toBe(false)
  })

  it('ignores one where nothing has been paid out yet', () => {
    expect(isUnfunded(LEDGER.find((p) => p.id === 'e'))).toBe(false)
  })

  it('totals them per currency, never mixing the two', () => {
    expect(unfundedPurchases(LEDGER).totals).toEqual([
      { country: 'JP', amount: 11000, count: 2 },
      { country: 'IN', amount: 1450, count: 1 },
    ])
  })

  it('shows the biggest first, since that is the one worth checking', () => {
    expect(unfundedPurchases(LEDGER).rows[0].id).toBe('a')
  })

  it('reads what actually left, not what it cost', () => {
    // Cost 5,000 but only 2,000 has left your pocket so far.
    const partial = [{ id: 'p', cost: 5000, paid: 2000, due: 5000, country: 'JP' }]
    expect(unfundedPurchases(partial).totals[0].amount).toBe(2000)
  })

  it('falls back to the cost when paid was never recorded', () => {
    expect(unfundedPurchases([{ id: 'q', cost: 700, country: 'JP' }]).totals[0].amount).toBe(700)
  })

  it('says nothing about an empty or broken ledger', () => {
    expect(unfundedPurchases([]).count).toBe(0)
    expect(unfundedPurchases().count).toBe(0)
    expect(() => unfundedPurchases([null, {}, undefined])).not.toThrow()
  })

  // It reports. It does not fix.
  it('never changes a row it reports on', () => {
    const before = JSON.stringify(LEDGER)
    unfundedPurchases(LEDGER)
    expect(JSON.stringify(LEDGER)).toBe(before)
  })
})

// Repairing one of those rows: writing the half that was never written.
describe('recording the money that left, after the fact', () => {
  const purchase = {
    id: 'old', friend: 'Kenji', item: 'Concert ticket', country: 'JP',
    cost: 8000, paid: 8000, due: 8000, received: 0, date: new Date(2026, 5, 14, 12),
  }

  it('writes the expense and the link in one commit', () => {
    const ops = fundOps(purchase, 'MUFJ', 'JP')
    expect(ops.map((o) => o.name)).toEqual(['expenses', 'friendPurchases'])
    expect(ops[1].data(['new-id'])).toEqual({ expenseId: 'new-id' })
  })

  it('takes the amount that actually left, not what it cost', () => {
    expect(fundOps({ ...purchase, cost: 8000, paid: 3000 }, 'MUFJ', 'JP')[0].data.amount).toBe(3000)
  })

  // The money left in June. An expense dated today would move this month's
  // total instead of the one it belongs to.
  it('dates it when the money left, not today', () => {
    expect(fundOps(purchase, 'MUFJ', 'JP')[0].data.date).toBe(purchase.date)
  })

  it('names what it was for, so it is not a mystery row in History', () => {
    expect(fundOps(purchase, 'MUFJ', 'JP')[0].data.note).toBe('For Kenji · Concert ticket')
  })

  it('carries the card and the currency it implies', () => {
    expect(fundOps(purchase, 'ICICI', 'IN')[0].data).toMatchObject({
      paymentMethod: 'ICICI',
      country: 'IN',
    })
  })

  it('refuses to write anything without a card, an id or an amount', () => {
    expect(fundOps(purchase, '', 'JP')).toEqual([])
    expect(fundOps({ ...purchase, id: null }, 'MUFJ', 'JP')).toEqual([])
    expect(fundOps({ ...purchase, cost: 0, paid: 0 }, 'MUFJ', 'JP')).toEqual([])
  })

  // Once repaired the row stops being flagged, because it now points at the
  // expense that funded it.
  it('takes the row out of the audit once it is linked', () => {
    expect(isUnfunded(purchase)).toBe(true)
    expect(isUnfunded({ ...purchase, expenseId: 'new-id' })).toBe(false)
  })
})
