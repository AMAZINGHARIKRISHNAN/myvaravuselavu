import { describe, expect, it } from 'vitest'
import { findOldRecords } from './repairOld'
import { accountBalance } from './balances'
import { cardBalance } from './wallet'
import { markPaidOps, reportLines } from './reimburse'

const day = (n) => new Date(2026, 5, n, 12)

// Applies ops to plain arrays, the way Firestore would.
function apply(db, ops) {
  const next = Object.fromEntries(Object.entries(db).map(([k, v]) => [k, [...v]]))
  const ids = ops.map((op, i) => op.id ?? `new-${i}`)
  ops.forEach((op, i) => {
    const data = typeof op.data === 'function' ? op.data(ids) : op.data
    const rows = next[op.name]
    if (op.op === 'set') rows.push({ id: ids[i], ...data })
    if (op.op === 'update') next[op.name] = rows.map((r) => (r.id === op.id ? { ...r, ...data } : r))
    if (op.op === 'delete') next[op.name] = rows.filter((r) => r.id !== op.id)
  })
  return next
}

const empty = {
  commutePasses: [], commuteTrips: [], commuteClaims: [], income: [],
  officeReimbursements: [], expenses: [], accountEntries: [],
}
const find = (db) =>
  findOldRecords({
    passes: db.commutePasses, trips: db.commuteTrips, claims: db.commuteClaims,
    income: db.income, items: db.officeReimbursements, expenses: db.expenses,
  })
const bank = { id: 'a1', label: 'MUFJ', country: 'JP', openingBalance: 100000 }
const bankBalance = (db) =>
  accountBalance(bank, {
    expenses: db.expenses, income: db.income, accountEntries: db.accountEntries,
    officeItems: db.officeReimbursements, passes: db.commutePasses,
  }, [bank])
const sum = (rows) => rows.reduce((s, r) => s + r.amount, 0)

describe('old commuter passes', () => {
  const pass = { id: 'p1', label: 'June pass', cost: 9000, paidFrom: 'MUFJ', startDate: day(1), endDate: day(30) }

  it('books the cost as spending without moving the account', () => {
    const db = { ...empty, commutePasses: [pass] }
    const [row] = find(db)
    const after = apply(db, row.ops)
    expect(after.expenses).toHaveLength(1)
    expect(after.expenses[0]).toMatchObject({ amount: 9000, category: 'Transport', commutePassId: 'p1' })
    expect(after.commutePasses[0].expenseId).toBe(after.expenses[0].id)
    expect(bankBalance(db)).toBe(91000)
    expect(bankBalance(after)).toBe(91000)
    expect(find(after)).toEqual([])
  })

  it('leaves a card balance alone too', () => {
    const db = { ...empty, commutePasses: [{ ...pass, paidFrom: 'Pasmo' }] }
    const after = apply(db, find(db)[0].ops)
    const card = (d) => cardBalance('Pasmo', [{ amount: 20000, date: day(1) }], d.expenses, [], d.commutePasses, [])
    expect(card(db)).toBe(11000)
    expect(card(after)).toBe(11000)
  })

  it('removes the daily fares the pass already covered, and says how many', () => {
    const db = {
      ...empty,
      commutePasses: [pass],
      commuteTrips: [
        { id: 't1', date: day(3), amount: 280, expenseId: 'f1' },
        { id: 't2', date: new Date(2026, 6, 3), amount: 280, expenseId: 'f2' },
      ],
      expenses: [
        { id: 'f1', amount: 280, paymentMethod: 'Pasmo', date: day(3) },
        { id: 'f2', amount: 280, paymentMethod: 'Pasmo', date: new Date(2026, 6, 3) },
      ],
    }
    const [row] = find(db)
    expect(row).toMatchObject({ fareCount: 1, fareTotal: 280 })
    const after = apply(db, row.ops)
    expect(after.expenses.map((e) => e.amount).sort()).toEqual([280, 9000])
    expect(after.commuteTrips[0]).toMatchObject({ expenseId: null, passCovered: true })
    expect(after.commuteTrips[1].expenseId).toBe('f2')
  })

  it('points out an expense that may already be this pass', () => {
    const typed = { id: 'e1', amount: 9000, paymentMethod: 'MUFJ', note: 'pass', date: day(2) }
    const [row] = find({ ...empty, commutePasses: [pass], expenses: [typed] })
    expect(row.twin.id).toBe('e1')
    const [other] = find({ ...empty, commutePasses: [pass], expenses: [{ ...typed, date: new Date(2026, 3, 1) }] })
    expect(other.twin).toBeNull()
  })

  it('ignores passes already booked, free ones and ones with no date', () => {
    expect(find({ ...empty, commutePasses: [
      { ...pass, expenseId: 'e1' }, { ...pass, cost: 0 }, { ...pass, startDate: null },
    ] })).toEqual([])
  })
})

describe('claims paid before the correction', () => {
  // ¥5,000 fronted from the bank, all of it once booked as income.
  const paidOld = (amount, extra = {}) => ({
    ...empty,
    commuteClaims: [{ id: 'c1', name: 'June', status: 'paid', incomeId: 'i1', receivedVia: 'separate', ...extra }],
    income: [{ id: 'i1', amount, account: 'MUFJ', date: day(20) }],
    officeReimbursements: [{ id: 'o1', amount: 5000, paidWith: 'MUFJ', claimId: 'c1', date: day(5) }],
  })

  it('takes your own money out of income and keeps the balance', () => {
    const db = paidOld(5000)
    const after = apply(db, find(db)[0].ops)
    expect(after.income).toEqual([])
    expect(after.accountEntries[0]).toMatchObject({ direction: 'credit', account: 'MUFJ', amount: 5000 })
    expect(bankBalance(after)).toBe(bankBalance(db))
    expect(after.commuteClaims[0]).toMatchObject({ incomeId: null, receivedVia: 'separate' })
    expect(find(after)).toEqual([])
  })

  it('keeps a surplus as income', () => {
    const db = paidOld(6500)
    const after = apply(db, find(db)[0].ops)
    expect(sum(after.income)).toBe(1500)
    expect(after.commuteClaims[0].incomeId).toBe('i1')
    expect(bankBalance(after)).toBe(bankBalance(db))
  })

  it('books what the office never paid back as spending', () => {
    const db = paidOld(4000)
    const after = apply(db, find(db)[0].ops)
    expect(sum(after.expenses)).toBe(1000)
    expect(bankBalance(after)).toBe(bankBalance(db))
  })

  it('ends up where a claim paid today would', () => {
    for (const total of [4000, 5000, 6500]) {
      const db = paidOld(total)
      const fixed = apply(db, find(db)[0].ops)
      const claim = { id: 'c1', name: 'June' }
      const fresh = apply({ ...db, income: [] }, markPaidOps({
        claim,
        lines: reportLines('c1', { items: db.officeReimbursements, trips: [] }),
        total, account: 'MUFJ', paidOn: day(20),
      }))
      expect(sum(fixed.income)).toBe(sum(fresh.income))
      expect(sum(fixed.expenses)).toBe(sum(fresh.expenses))
      expect(sum(fixed.accountEntries)).toBe(sum(fresh.accountEntries))
      expect(bankBalance(fixed)).toBe(bankBalance(fresh))
    }
  })

  it('leaves correct claims alone', () => {
    expect(find(paidOld(5000, { repaidEntryId: null }))).toEqual([])
    expect(find(paidOld(5000, { receivedVia: 'salary' }))).toEqual([])
    expect(find(paidOld(5000, { incomeId: null }))).toEqual([])
    // Only commute days on it: that payout really is income against the fares.
    expect(find({ ...paidOld(5000), officeReimbursements: [] })).toEqual([])
  })
})
