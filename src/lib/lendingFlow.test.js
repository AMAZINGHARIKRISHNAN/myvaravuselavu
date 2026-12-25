import { describe, it, expect } from 'vitest'
import { accountBalance } from './balances'
import { setMethodOps } from './bulkEdit'
import { isUnfunded, unfundedPurchases } from './friendLedger'

// Lending, followed all the way through the app's own maths.
//
// The rule: money handed to a friend has LEFT the account. It must come off the
// balance, and it must show as owed back. Those are two records — an expense
// and a friend row — and the whole point is that neither can exist without the
// other.
//
// Everything below uses the real accountBalance, the same function the Wallet
// screen reads. Nothing here re-implements a total.

const MUFJ = { label: 'MUFJ', country: 'JP', openingBalance: 200000 }
const ACCOUNTS = [MUFJ, { label: 'ICICI', country: 'IN', openingBalance: 50000 }]

// What the friend form writes when a source is chosen: the money leaving, and
// the row saying it is coming back.
const lend = ({ amount, friend, from }) => ({
  expense: {
    id: `x-${friend}`,
    amount,
    category: 'Other',
    country: 'JP',
    paymentMethod: from,
    store: '',
    note: `For ${friend}`,
    date: new Date(2026, 7, 10, 12),
  },
  friendRow: {
    id: `f-${friend}`,
    friend,
    item: 'Money lent',
    country: 'JP',
    cost: amount,
    paid: amount,
    due: amount,
    received: 0,
    expenseId: `x-${friend}`,
  },
})

describe('money lent leaves the account', () => {
  it('comes straight off the balance', () => {
    const { expense } = lend({ amount: 5000, friend: 'Kenji', from: 'MUFJ' })
    expect(accountBalance(MUFJ, { expenses: [] }, ACCOUNTS)).toBe(200000)
    expect(accountBalance(MUFJ, { expenses: [expense] }, ACCOUNTS)).toBe(195000)
  })

  it('comes off the account that actually paid, and no other', () => {
    const { expense } = lend({ amount: 5000, friend: 'Kenji', from: 'MUFJ' })
    const icici = ACCOUNTS[1]
    expect(accountBalance(icici, { expenses: [expense] }, ACCOUNTS)).toBe(50000)
  })

  it('shows as owed back at the same time', () => {
    const { friendRow } = lend({ amount: 5000, friend: 'Kenji', from: 'MUFJ' })
    const owed = (friendRow.due || 0) - (friendRow.received || 0)
    expect(owed).toBe(5000)
    // And it is not one of the rows the ledger flags as unfunded, because the
    // money leaving was recorded.
    expect(isUnfunded(friendRow)).toBe(false)
  })

  it('adds up over several loans', () => {
    const a = lend({ amount: 5000, friend: 'Kenji', from: 'MUFJ' })
    const b = lend({ amount: 12000, friend: 'Arun', from: 'MUFJ' })
    expect(accountBalance(MUFJ, { expenses: [a.expense, b.expense] }, ACCOUNTS)).toBe(183000)
    const owed = [a.friendRow, b.friendRow].reduce((s, r) => s + (r.due - r.received), 0)
    expect(owed).toBe(17000)
  })

  // Paying it back credits the account. The round trip has to end where it
  // started, or lending quietly costs money that was never spent.
  it('returns to where it started when the friend pays back', () => {
    const { expense } = lend({ amount: 5000, friend: 'Kenji', from: 'MUFJ' })
    // What the Friends page writes on settle: a credit, not income.
    const repayment = {
      id: 'r1',
      account: 'MUFJ',
      direction: 'credit',
      amount: 5000,
      country: 'JP',
      date: new Date(2026, 7, 20, 12),
    }
    expect(
      accountBalance(MUFJ, { expenses: [expense], accountEntries: [repayment] }, ACCOUNTS)
    ).toBe(200000)
  })
})

// The state the app was in before: the debt recorded, the money never leaving.
describe('the shape that used to be written, and how it is found', () => {
  const orphan = {
    id: 'old',
    friend: 'Kenji',
    item: 'Concert ticket',
    country: 'JP',
    cost: 8000,
    paid: 8000,
    due: 8000,
    received: 0,
  }

  it('leaves the balance untouched, which is the whole defect', () => {
    expect(accountBalance(MUFJ, { expenses: [] }, ACCOUNTS)).toBe(200000)
    expect(isUnfunded(orphan)).toBe(true)
  })

  // Collecting on one of these RAISES a balance that never fell.
  it('rises above where it started once collected', () => {
    const repayment = {
      id: 'r1', account: 'MUFJ', direction: 'credit', amount: 8000, country: 'JP',
      date: new Date(2026, 7, 20, 12),
    }
    expect(accountBalance(MUFJ, { expenses: [], accountEntries: [repayment] }, ACCOUNTS)).toBe(208000)
  })

  it('is exactly what the Friends card counts and totals', () => {
    const found = unfundedPurchases([orphan])
    expect(found.count).toBe(1)
    expect(found.totals).toEqual([{ country: 'JP', amount: 8000, count: 1 }])
  })
})

// And once an expense exists for it, naming the card is what makes it count.
describe('an expense with no card does not move any balance', () => {
  const noCard = { id: 'n1', amount: 5000, category: 'Other', country: 'JP', date: new Date(2026, 7, 10, 12) }

  it('sits outside every account until a card is named', () => {
    expect(accountBalance(MUFJ, { expenses: [noCard] }, ACCOUNTS)).toBe(200000)
  })

  it('lands on the account as soon as one is', () => {
    const [op] = setMethodOps([noCard], 'MUFJ', ACCOUNTS)
    const fixed = { ...noCard, ...op.data }
    expect(accountBalance(MUFJ, { expenses: [fixed] }, ACCOUNTS)).toBe(195000)
  })
})
