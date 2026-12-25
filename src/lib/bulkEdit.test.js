import { describe, it, expect } from 'vitest'
import { setMethodOps, currencyChanges, missingMethod, deleteWithLinksOps } from './bulkEdit'

// Deleting from History: the record and everything pointing at it, as ONE
// commit. Cleanup used to wait for the server, so offline it never happened.
describe('deleting a record together with its links', () => {
  const loaded = { orders: [], claims: [], windfalls: [], officeItems: [], passes: [] }

  it('takes a commute trip with its expense, in the same commit', () => {
    const { ops, loose } = deleteWithLinksOps('expense', { id: 'x1', commuteTripId: 't1', groupEntryId: 'g1' }, loaded)
    expect(ops).toEqual([
      { op: 'delete', name: 'expenses', id: 'x1' },
      { op: 'delete', name: 'groupExpenses', id: 'g1' },
      { op: 'delete', name: 'commuteTrips', id: 't1' },
    ])
    expect(loose).toEqual([])
  })

  it('unlinks an order only while it still points here', () => {
    const orders = [{ id: 'o1', expenseId: 'x1' }]
    expect(deleteWithLinksOps('expense', { id: 'x1', orderId: 'o1' }, { ...loaded, orders }).ops[1]).toEqual({
      op: 'update', name: 'onlineOrders', id: 'o1', data: { expenseId: null },
    })
    // Re-linked to a newer expense: leave it alone.
    const moved = [{ id: 'o1', expenseId: 'x2' }]
    expect(deleteWithLinksOps('expense', { id: 'x1', orderId: 'o1' }, { ...loaded, orders: moved }).ops).toHaveLength(1)
  })

  // An update to a missing doc would fail the whole batch, record included.
  it('never puts an update to a doc it has not seen into the commit', () => {
    const { ops } = deleteWithLinksOps('expense', { id: 'x1', orderId: 'gone' }, loaded)
    expect(ops).toEqual([{ op: 'delete', name: 'expenses', id: 'x1' }])
  })

  it('sends a link it cannot check yet on its own', () => {
    const { ops, loose } = deleteWithLinksOps('expense', { id: 'x1', orderId: 'o1' }, {})
    expect(ops).toHaveLength(1)
    expect(loose).toEqual([{ op: 'update', name: 'onlineOrders', id: 'o1', data: { expenseId: null } }])
  })

  // The claim stayed "paid" with no money behind it.
  it('reopens the claim a deleted reimbursement paid, with its lines', () => {
    const claims = [{ id: 'c1', status: 'paid', incomeId: 'i1', receivedVia: 'separate' }]
    const officeItems = [
      { id: 'it1', claimId: 'c1', status: 'received' },
      { id: 'it2', claimId: 'other', status: 'received' },
    ]
    const { ops } = deleteWithLinksOps('income', { id: 'i1', claimId: 'c1' }, { ...loaded, claims, officeItems })
    expect(ops).toEqual([
      { op: 'delete', name: 'income', id: 'i1' },
      {
        op: 'update',
        name: 'commuteClaims',
        id: 'c1',
        data: { status: 'approved', incomeId: null, receivedVia: null, paidAt: null, repaidEntryId: null, shortfallExpenseId: null },
      },
      { op: 'update', name: 'officeReimbursements', id: 'it1', data: { status: 'applied' } },
    ])
  })

  it('reopens claims that were settled inside a deleted salary', () => {
    const claims = [{ id: 'c2', status: 'paid', incomeId: null, receivedVia: 'salary', salaryIncomeId: 'sal' }]
    const { ops } = deleteWithLinksOps('income', { id: 'sal' }, { ...loaded, claims })
    expect(ops[1]).toMatchObject({ name: 'commuteClaims', id: 'c2', data: { status: 'approved', receivedVia: null, salaryIncomeId: null } })
  })

  // A paid claim also booked a credit for fronted costs and an expense for any
  // shortfall; reopening it must take those back out, or the balance keeps them.
  it('removes what a reopened claim booked besides its income', () => {
    const claims = [
      { id: 'c1', status: 'paid', incomeId: 'i1', repaidEntryId: 'ae1', shortfallExpenseId: 'sx1' },
      { id: 'c2', status: 'paid', salaryIncomeId: 'i1', repaidEntryId: 'ae2' },
    ]
    const { ops } = deleteWithLinksOps('income', { id: 'i1', claimId: 'c1' }, { ...loaded, claims })
    expect(ops).toContainEqual({ op: 'delete', name: 'accountEntries', id: 'ae1' })
    expect(ops).toContainEqual({ op: 'delete', name: 'expenses', id: 'sx1' })
    expect(ops).toContainEqual({ op: 'delete', name: 'accountEntries', id: 'ae2' })
  })

  // While a pass points at its expense, its cost is not deducted separately;
  // deleting the expense without unlinking made the cost vanish everywhere.
  it('unlinks a commuter pass from its deleted cost expense', () => {
    const passes = [{ id: 'p1', expenseId: 'x1' }]
    const { ops } = deleteWithLinksOps('expense', { id: 'x1', commutePassId: 'p1' }, { ...loaded, passes })
    expect(ops).toContainEqual({ op: 'update', name: 'commutePasses', id: 'p1', data: { expenseId: null } })
  })

  // The All feed hides a windfall that has an incomeId; left pointing at a
  // deleted income, the gain disappeared from the feed entirely.
  it('unhooks a windfall from its deleted income', () => {
    const windfalls = [{ id: 'w1', incomeId: 'i1' }, { id: 'w2', incomeId: 'other' }]
    const { ops } = deleteWithLinksOps('income', { id: 'i1' }, { ...loaded, windfalls })
    expect(ops).toEqual([
      { op: 'delete', name: 'income', id: 'i1' },
      { op: 'update', name: 'windfalls', id: 'w1', data: { incomeId: null } },
    ])
  })

  it('puts a refunded order back to pending', () => {
    const orders = [{ id: 'o1', refundIncomeId: 'i1' }]
    expect(deleteWithLinksOps('income', { id: 'i1', orderId: 'o1' }, { ...loaded, orders }).ops[1].data).toEqual({
      refundIncomeId: null, refundStatus: 'pending',
    })
  })
})
import { currencyMismatches } from './currencyAudit'
import { countryOf } from './money'

const ACCOUNTS = [
  { id: 'a1', label: 'MUFJ', country: 'JP' },
  { id: 'a2', label: 'ICICI', country: 'IN' },
]
const ROWS = [
  { id: 'e1', amount: 900, category: 'Food', country: 'JP' },
  { id: 'e2', amount: 1200, category: 'Food', country: 'JP' },
  { id: 'e3', amount: 450, category: 'Snacks', paymentMethod: 'Pasmo', country: 'JP' },
]

describe('putting a payment method on many records at once', () => {
  it('writes the method and the currency it implies, together', () => {
    expect(setMethodOps(ROWS.slice(0, 2), 'ICICI', ACCOUNTS)).toEqual([
      { op: 'update', name: 'expenses', id: 'e1', data: { paymentMethod: 'ICICI', country: 'IN' } },
      { op: 'update', name: 'expenses', id: 'e2', data: { paymentMethod: 'ICICI', country: 'IN' } },
    ])
  })

  it('takes a fixed card at its word', () => {
    expect(setMethodOps([ROWS[0]], 'Edenred', ACCOUNTS)[0].data).toEqual({
      paymentMethod: 'Edenred',
      country: 'JP',
    })
  })

  // Cash is the one method that holds both. Writing a country from it would be
  // inventing an answer, so the record keeps the one it had.
  it('leaves the currency alone when the method cannot name one', () => {
    expect(setMethodOps([ROWS[0]], 'Cash', ACCOUNTS)[0].data).toEqual({ paymentMethod: 'Cash' })
  })

  it('touches no other field', () => {
    for (const op of setMethodOps(ROWS, 'MUFJ', ACCOUNTS)) {
      expect(Object.keys(op.data).sort()).toEqual(['country', 'paymentMethod'])
    }
  })

  it('ignores repeats, blanks and a missing method', () => {
    expect(setMethodOps([ROWS[0], ROWS[0]], 'MUFJ', ACCOUNTS)).toHaveLength(1)
    expect(setMethodOps([{ amount: 5 }], 'MUFJ', ACCOUNTS)).toEqual([])
    expect(setMethodOps(ROWS, '', ACCOUNTS)).toEqual([])
    expect(setMethodOps(ROWS, null, ACCOUNTS)).toEqual([])
  })
})

// Moving records between two totals that must never be added together is not
// something to discover afterwards.
describe('warning when the currency would move', () => {
  it('counts the records that would change currency, and says to which', () => {
    expect(currencyChanges(ROWS, 'ICICI', ACCOUNTS)).toEqual({ count: 3, to: 'IN' })
  })

  it('says nothing when they are already that currency', () => {
    expect(currencyChanges(ROWS, 'MUFJ', ACCOUNTS)).toEqual({ count: 0, to: 'JP' })
  })

  it('says nothing for a method that cannot decide', () => {
    expect(currencyChanges(ROWS, 'Cash', ACCOUNTS)).toEqual({ count: 0, to: null })
  })
})

describe('finding the rows with no method on them', () => {
  it('picks out exactly the ones showing a dash', () => {
    expect(missingMethod(ROWS).map((r) => r.id)).toEqual(['e1', 'e2'])
  })

  it('survives a broken list', () => {
    expect(() => missingMethod([null, undefined, {}])).not.toThrow()
  })
})

// The whole point: a record that had no method must come out of this as one the
// auditor is happy with.
describe('a corrected record passes the currency audit', () => {
  it('agrees with the auditor for every method offered', () => {
    for (const method of ['MUFJ', 'ICICI', 'Pasmo', 'UPI', 'Edenred']) {
      const [op] = setMethodOps([ROWS[0]], method, ACCOUNTS)
      const fixed = { ...ROWS[0], ...op.data }
      expect(currencyMismatches({ expenses: [fixed] }, ACCOUNTS)).toEqual([])
      // And countryOf agrees with what was written.
      expect(countryOf(fixed)).toBe(fixed.country)
    }
  })
})
