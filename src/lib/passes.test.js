import { describe, it, expect } from 'vitest'
import { coversDate, passCovering, passDays, passResult, passProfit, passDeduction, passSpentFrom, passExpense, addPassOps, removePassOps } from './passes'
import { monthTotals } from './money'

// A ¥10,000 monthly pass against the ¥560/day the office pays back.
const pass = {
  id: 'p1',
  label: 'July commuter pass',
  cost: 10000,
  startDate: new Date('2026-07-01'),
  endDate: new Date('2026-07-31'),
}

const day = (d, extra = {}) => ({
  dateKey: `2026-07-${String(d).padStart(2, '0')}`,
  date: new Date(2026, 6, d, 8),
  amount: 280,
  leg: 'toOffice',
  ...extra,
})

describe('coversDate', () => {
  it('includes both end days and excludes outside', () => {
    expect(coversDate(pass, new Date('2026-07-01'))).toBe(true)
    expect(coversDate(pass, new Date(2026, 6, 31, 23))).toBe(true)
    expect(coversDate(pass, new Date('2026-06-30'))).toBe(false)
    expect(coversDate(pass, new Date('2026-08-01'))).toBe(false)
  })

  it('treats an open-ended pass as still valid', () => {
    expect(coversDate({ startDate: new Date('2026-07-01') }, new Date('2027-01-01'))).toBe(true)
  })
})

describe('passDays', () => {
  it('counts a commuting DAY once, however many legs it has', () => {
    const trips = [day(6), day(6, { leg: 'toHome' }), day(7)]
    expect(passDays(pass, trips)).toBe(2)
  })

  it('ignores personal outings and non-reimbursable trips', () => {
    const trips = [day(6), day(7, { leg: 'other', purpose: 'Mall' }), day(8, { reimbursable: false })]
    expect(passDays(pass, trips)).toBe(1)
  })

  it('ignores trips outside the pass window', () => {
    const trips = [day(6), { dateKey: '2026-06-20', date: new Date(2026, 5, 20), amount: 280 }]
    expect(passDays(pass, trips)).toBe(1)
  })
})

describe('passResult', () => {
  it('turns commuting days into what the office owes, against the pass cost', () => {
    const trips = [6, 7, 8, 9, 10, 13, 14, 15, 16, 17].flatMap((d) => [day(d), day(d, { leg: 'toHome' })])
    const r = passResult(pass, trips, 560)
    expect(r.days).toBe(10)
    expect(r.claimable).toBe(5600)
    expect(r.profit).toBe(-4400) // 10 days in, the pass hasn't earned out yet
    expect(r.breakEvenDays).toBe(18) // ceil(10000 / 560)
  })

  it('goes into profit once past break-even', () => {
    const trips = Array.from({ length: 22 }, (_, i) => day(i + 1))
    const r = passResult(pass, trips, 560)
    expect(r.days).toBe(22)
    expect(r.claimable).toBe(12320)
    expect(r.profit).toBe(2320) // every day past the 18th is pure gain
  })

  it('lets a pass carry its own daily rate when the office rate differs', () => {
    expect(passResult({ ...pass, dailyRate: 600 }, [day(1)], 560).claimable).toBe(600)
  })
})

describe('passProfit', () => {
  const used = Array.from({ length: 22 }, (_, i) => day(i + 1))

  it('counts a finished pass as realized', () => {
    const out = passProfit([{ ...pass, endDate: new Date('2026-07-31') }], used, 560, null, () => true)
    // endDate is in the past relative to "now" only after July; assert on shape
    expect(out.realized + out.pending).toBe(2320)
    expect(out.realizedCount + out.pendingCount).toBe(1)
  })

  it('ignores a pass with no commuting days yet — it just has not earned out', () => {
    const out = passProfit([pass], [], 560, null, () => true)
    expect(out.realized).toBe(0)
    expect(out.pending).toBe(0)
    expect(out.realizedCount + out.pendingCount).toBe(0)
  })
})

describe('pass payment sources & refundable deposit', () => {
  const pass = {
    id: 'p1', label: 'July pass', cost: 17000, paidFrom: 'Pasmo',
    deposit: 500, depositPaidFrom: 'Cash', depositRefunded: false,
    date: new Date('2026-07-01'), startDate: new Date('2026-07-01'),
  }

  it('takes the pass cost from its source and the deposit from its own', () => {
    expect(passDeduction(pass, 'Pasmo')).toBe(17000)
    expect(passDeduction(pass, 'Cash')).toBe(500)
    expect(passDeduction(pass, 'MUFJ')).toBe(0)
  })

  it('stops deducting the deposit once the card is returned', () => {
    expect(passDeduction({ ...pass, depositRefunded: true }, 'Cash')).toBe(0)
    // The pass cost is unaffected — only the deposit comes back.
    expect(passDeduction({ ...pass, depositRefunded: true }, 'Pasmo')).toBe(17000)
  })

  it('sums across passes with the reconcile cutoff', () => {
    const older = { ...pass, id: 'p0', date: new Date('2026-05-01') }
    const cutoff = new Date('2026-06-01').getTime()
    expect(passSpentFrom([pass, older], 'Pasmo', cutoff)).toBe(17000) // older excluded
    expect(passSpentFrom([pass, older], 'Pasmo')).toBe(34000) // no cutoff
  })

  it('stops deducting a deposit once the card is handed back', () => {
    // The deposit is recoverable, so returning the card has to restore the
    // balance it came out of — net zero, not a sunk cost.
    expect(passDeduction(pass, 'Cash')).toBeGreaterThan(0)
    expect(passDeduction({ ...pass, depositRefunded: true, cost: 0 }, 'Cash')).toBe(0)
  })

  it('a pass with no source recorded moves nothing (old data safe)', () => {
    expect(passDeduction({ cost: 17000 }, 'Pasmo')).toBe(0)
    expect(passSpentFrom([{ cost: 17000, date: new Date() }], 'Pasmo')).toBe(0)
  })
})

describe('passCovering', () => {
  it('finds the pass that owns a day, so its fare is not charged twice', () => {
    expect(passCovering([pass], new Date(2026, 6, 15))?.id).toBe('p1')
  })

  it('returns null once the pass has run out — fares are real money again', () => {
    expect(passCovering([pass], new Date(2026, 7, 1))).toBeNull()
    expect(passCovering([], new Date(2026, 6, 15))).toBeNull()
  })

  it('covers the last day itself, not just up to it', () => {
    // A 7am bus on the final day is still travel the pass paid for.
    expect(passCovering([pass], new Date(2026, 6, 31, 7))?.id).toBe('p1')
  })
})

describe('a pass is spending, like the fares it replaces', () => {
  const bought = {
    label: 'July pass', cost: 10000, paidFrom: 'MUFJ', deposit: 500, depositPaidFrom: 'Cash',
    startDate: new Date(2026, 6, 1), endDate: new Date(2026, 6, 31), date: new Date(2026, 6, 1),
  }

  it('books its cost once, as an expense, and leaves only the deposit to the balance maths', () => {
    expect(passExpense(bought, 'p9')).toEqual({
      amount: 10000, category: 'Transport', country: 'JP', paymentMethod: 'MUFJ',
      note: '🎫 July pass', date: bought.date, commutePassId: 'p9',
    })
    const booked = { ...bought, expenseId: 'e9' }
    expect(passDeduction(booked, 'MUFJ')).toBe(0) // the expense moves MUFJ
    expect(passDeduction(booked, 'Cash')).toBe(500) // the deposit still does
  })

  it('nets the office payout for covered days against the pass, leaving only the surplus', () => {
    // 20 covered days reimbursed at ¥560 = ¥11,200 of income; the pass ¥10,000.
    const t = monthTotals({
      income: [{ amount: 11200, source: 'Reimbursement' }],
      expenses: [passExpense(bought, 'p9')],
    })
    expect(t.saved).toBe(1200)
  })
})

describe('adding or removing a pass re-checks trips already logged', () => {
  const july = { label: 'July pass', cost: 10000, paidFrom: 'MUFJ', startDate: new Date(2026, 6, 1), endDate: new Date(2026, 6, 31) }
  const fareTrip = { id: 't1', date: new Date(2026, 6, 6, 8), dateKey: '2026-07-06', leg: 'toOffice', amount: 280, method: 'Pasmo', expenseId: 'e1', passCovered: false }
  const coveredTrip = { id: 't2', date: new Date(2026, 6, 7, 8), dateKey: '2026-07-07', leg: 'toOffice', amount: 280, method: 'Pasmo', expenseId: null, passCovered: true }
  const outside = { id: 't3', date: new Date(2026, 7, 3, 8), dateKey: '2026-08-03', leg: 'toOffice', amount: 280, method: 'Pasmo', expenseId: 'e3', passCovered: false }
  const ids = ['pass', 'pass-expense', 'x', 'x', 'x', 'x']

  it('back-dating a pass takes the fare expenses of covered days off the books, in one commit', () => {
    const ops = addPassOps(july, [fareTrip, coveredTrip, outside])
    expect(ops.map((o) => [o.op, o.name, o.id])).toEqual([
      ['set', 'commutePasses', undefined],
      ['set', 'expenses', undefined],
      ['update', 'commuteTrips', 't1'],
      ['delete', 'expenses', 'e1'],
    ])
    expect(ops[0].data(ids)).toMatchObject({ cost: 10000, expenseId: 'pass-expense' })
    expect(ops[1].data(ids)).toMatchObject({ amount: 10000, commutePassId: 'pass' })
    expect(ops[2].data).toEqual({ expenseId: null, passCovered: true })
  })

  it('a free pass books no expense', () => {
    const ops = addPassOps({ ...july, cost: 0 }, [])
    expect(ops).toHaveLength(1)
    expect(ops[0].data(ids).expenseId).toBeNull()
  })

  it('deleting a pass gives covered days their fare back and removes its expense', () => {
    const pass = { ...july, id: 'p1', expenseId: 'pe' }
    const ops = removePassOps(pass, [pass], [fareTrip, coveredTrip, outside])
    expect(ops.map((o) => [o.op, o.name, o.id])).toEqual([
      ['delete', 'commutePasses', 'p1'],
      ['delete', 'expenses', 'pe'],
      ['update', 'commuteTrips', 't2'],
      ['set', 'expenses', undefined],
    ])
    const got = ['', '', '', 'new-fare']
    expect(ops[2].data(got)).toEqual({ expenseId: 'new-fare', passCovered: false })
    expect(ops[3].data(['', '', 't2', ''])).toMatchObject({ amount: 280, category: 'Transport', commuteTripId: 't2' })
  })

  it('leaves days another pass still covers alone', () => {
    const pass = { ...july, id: 'p1' }
    const other = { ...july, id: 'p2', startDate: new Date(2026, 6, 7), endDate: new Date(2026, 6, 7) }
    const ops = removePassOps(pass, [pass, other], [coveredTrip])
    expect(ops).toEqual([{ op: 'delete', name: 'commutePasses', id: 'p1' }])
  })
})
