// Records saved before the books were corrected, and the writes that fix them.
//
//   passes — a commuter pass used to leave the account without being booked as
//            spending, while the office's payout for those days was income
//   claims — the whole payout used to be income, including the part that only
//            paid you back for things you fronted
//
// Both made income look higher than it was. Nothing here runs by itself: the
// screen lists what it found and each fix is one tap.
import { toDate } from './format'
import { countryOf } from './money'
import { coversDate, passExpense } from './passes'
import { payoutSplit, reportLines } from './reimburse'

const DAY = 86_400_000
const timeOf = (v) => toDate(v)?.getTime() ?? 0

function oldPass(pass, trips, expenses) {
  if (!((pass.cost || 0) > 0) || pass.expenseId) return null
  const date = pass.date ?? pass.startDate
  if (!toDate(date)) return null

  // Fares booked for days the pass had already paid for.
  const fares = trips.filter((t) => t.expenseId && coversDate(pass, t.date))
  const fareIds = new Set(fares.map((t) => t.expenseId))
  const fareTotal = expenses.filter((e) => fareIds.has(e.id)).reduce((s, e) => s + (e.amount || 0), 0)

  // It may have been typed in by hand at the time.
  const twin = expenses.find(
    (e) =>
      e.amount === pass.cost &&
      !e.commutePassId &&
      !fareIds.has(e.id) &&
      countryOf(e) === 'JP' &&
      Math.abs(timeOf(e.date) - timeOf(date)) <= 7 * DAY
  )

  return {
    id: `pass-${pass.id}`,
    kind: 'pass',
    name: pass.label || 'Commuter pass',
    date: toDate(date),
    spending: pass.cost,
    income: 0,
    fareCount: fares.length,
    fareTotal,
    twin: twin ?? null,
    ops: [
      { op: 'set', name: 'expenses', data: passExpense(pass, pass.id) },
      { op: 'update', name: 'commutePasses', id: pass.id, data: (ids) => ({ expenseId: ids[0] }) },
      ...fares.flatMap((t) => [
        { op: 'update', name: 'commuteTrips', id: t.id, data: { expenseId: null, passCovered: true } },
        { op: 'delete', name: 'expenses', id: t.expenseId },
      ]),
    ],
  }
}

function oldClaim(claim, { income, items, trips }) {
  // Reports paid since the correction always carry this field, even when null.
  if (claim.repaidEntryId !== undefined || !claim.incomeId || claim.receivedVia === 'salary') return null
  const booked = income.find((i) => i.id === claim.incomeId)
  if (!booked || !(booked.amount > 0)) return null
  const lines = reportLines(claim.id, { items, trips })
  const split = payoutSplit(lines, booked.amount)
  if (split.repaid === 0) return null

  const ops = []
  const at = {}
  // Same day and same account as the income it replaces, so the balance of
  // that account is exactly what it was.
  if (booked.account) {
    at.repaid = ops.length
    ops.push({
      op: 'set',
      name: 'accountEntries',
      data: {
        direction: 'credit',
        account: booked.account,
        amount: split.repaid,
        country: 'JP',
        reason: `💼 ${claim.name} · paid back what you fronted`,
        date: booked.date,
        claimId: claim.id,
      },
    })
  }
  if (split.shortfall > 0) {
    at.shortfall = ops.length
    ops.push({
      op: 'set',
      name: 'expenses',
      data: {
        amount: split.shortfall,
        category: 'Other',
        country: 'JP',
        paymentMethod: null,
        store: '',
        note: `💼 ${claim.name} · not paid back`,
        date: booked.date,
        claimId: claim.id,
      },
    })
  }
  ops.push(
    split.income > 0
      ? { op: 'update', name: 'income', id: booked.id, data: { amount: split.income } }
      : { op: 'delete', name: 'income', id: booked.id }
  )
  ops.push({
    op: 'update',
    name: 'commuteClaims',
    id: claim.id,
    data: (ids) => ({
      incomeId: split.income > 0 ? booked.id : null,
      // Without an income record, this is what says the money arrived.
      receivedVia: 'separate',
      repaidEntryId: at.repaid === undefined ? null : ids[at.repaid],
      shortfallExpenseId: at.shortfall === undefined ? null : ids[at.shortfall],
    }),
  })

  return {
    id: `claim-${claim.id}`,
    kind: 'claim',
    name: claim.name,
    date: toDate(booked.date),
    spending: split.shortfall,
    income: -split.repaid,
    fareCount: 0,
    fareTotal: 0,
    twin: null,
    ops,
  }
}

export function findOldRecords({ passes = [], trips = [], claims = [], income = [], items = [], expenses = [] } = {}) {
  return [
    ...passes.map((p) => oldPass(p, trips, expenses)),
    ...claims.map((c) => oldClaim(c, { income, items, trips })),
  ]
    .filter(Boolean)
    .sort((a, b) => (b.date?.getTime() || 0) - (a.date?.getTime() || 0))
}
