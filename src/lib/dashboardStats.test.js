import { describe, it, expect } from 'vitest'
import { spendingStats, categoryBreakdown, incomeSplit, daysBetween } from './dashboardStats'
import { monthRange } from './dateRanges'
import { nextPayDate, salaryPayDate } from './salary'

const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h)
const exp = (amount, date, extra = {}) => ({ amount, date, category: 'Food', ...extra })

describe('spendingStats — the current month', () => {
  const today = at(2026, 12, 10)
  const month = monthRange(0, today)
  const expenses = [
    exp(1000, at(2026, 12, 1)),
    exp(3000, at(2026, 12, 4), { category: 'Shopping', store: 'Amazon' }),
    exp(500, at(2026, 12, 10, 8)),
    exp(700, at(2026, 12, 10, 19)),
    // Rupees are other money: never in the yen figures.
    exp(9000, at(2026, 12, 10), { country: 'IN' }),
  ]
  const prevExpenses = [
    exp(2000, at(2026, 11, 3)),
    exp(4000, at(2026, 11, 10)),
    // After the same point last month: not part of the fair comparison.
    exp(10000, at(2026, 11, 20)),
  ]
  const s = spendingStats({ expenses, prevExpenses, month, today })

  it('totals yen only', () => {
    expect(s.total).toBe(5200)
    expect(s.count).toBe(4)
  })

  it('averages over the days that have passed, not the whole month', () => {
    expect(s.dailyAverage).toBe(520)
  })

  it('adds up today across the day', () => {
    expect(s.spentToday).toBe(1200)
  })

  it('draws one bar per day and marks the ones still to come', () => {
    expect(s.byDay).toHaveLength(31)
    expect(s.byDay[3].value).toBe(3000)
    expect(s.byDay[9]).toMatchObject({ today: true, future: false, value: 1200 })
    expect(s.byDay[10].future).toBe(true)
    expect(s.peak).toMatchObject({ day: 4, value: 3000 })
  })

  it('compares against last month at the same point in the month', () => {
    expect(s.prevSamePoint).toBe(6000)
    expect(s.vsLastMonth).toBe(-800)
    expect(s.prevTotal).toBe(16000)
  })

  it('projects the month from the pace so far', () => {
    expect(s.projected).toBeCloseTo((5200 / 10) * 31)
  })

  it('names the single biggest expense', () => {
    expect(s.biggest).toMatchObject({ amount: 3000, store: 'Amazon' })
  })

  it('reads Firestore timestamps as well as dates', () => {
    const ts = { toDate: () => at(2026, 12, 2) }
    const r = spendingStats({ expenses: [exp(800, ts)], month, today })
    expect(r.byDay[1].value).toBe(800)
  })

  it('skips records with an unreadable date instead of throwing', () => {
    const r = spendingStats({ expenses: [exp(800, null), exp(100, 'not a date')], month, today })
    expect(r.total).toBe(900)
    expect(r.byDay.every((d) => d.value === 0)).toBe(true)
  })
})

describe('spendingStats — a finished month', () => {
  const today = at(2026, 12, 10)
  const month = monthRange(1, today) // November
  const s = spendingStats({
    expenses: [exp(3000, at(2026, 11, 5)), exp(3000, at(2026, 11, 28))],
    prevExpenses: [exp(9000, at(2026, 10, 30))],
    month,
    today,
  })

  it('divides by every day of the month', () => {
    expect(s.dailyAverage).toBe(200)
  })

  it('has no today, no projection and no future days', () => {
    expect(s.spentToday).toBeNull()
    expect(s.projected).toBeNull()
    expect(s.byDay.some((d) => d.future || d.today)).toBe(false)
  })

  it('compares whole month against whole month', () => {
    expect(s.vsLastMonth).toBe(-3000)
  })
})

describe('spendingStats — an empty month', () => {
  it('says nothing rather than inventing numbers', () => {
    const today = at(2026, 12, 2)
    const s = spendingStats({ expenses: [], month: monthRange(0, today), today })
    expect(s.total).toBe(0)
    expect(s.peak).toBeNull()
    expect(s.biggest).toBeNull()
    expect(s.vsLastMonth).toBeNull()
    expect(s.projected).toBeNull() // two days is too early to project
    expect(s.topStore).toBeNull()
  })
})

describe('categoryBreakdown', () => {
  const expenses = [
    exp(6000, at(2026, 12, 1), { category: 'Food' }),
    exp(3000, at(2026, 12, 1), { category: 'Transport' }),
    exp(1000, at(2026, 12, 1), { category: undefined }),
    exp(5000, at(2026, 12, 1), { category: 'Food', country: 'IN' }),
  ]
  const prevExpenses = [exp(4000, at(2026, 11, 1), { category: 'Food' })]

  it('ranks yen spending by category with its share', () => {
    const b = categoryBreakdown({ expenses, prevExpenses })
    expect(b.total).toBe(10000)
    expect(b.rows.map((r) => r.category)).toEqual(['Food', 'Transport', 'Other'])
    expect(b.rows[0]).toMatchObject({ amount: 6000, share: 0.6, prev: 4000, change: 0.5 })
    expect(b.rows[1].change).toBeNull() // nothing last month to compare with
  })

  it('rolls the tail into "others"', () => {
    const b = categoryBreakdown({ expenses, limit: 1 })
    expect(b.rows).toHaveLength(1)
    expect(b.others).toEqual({ count: 2, amount: 4000 })
  })
})

describe('incomeSplit', () => {
  it('splits income into spent, sent and kept', () => {
    expect(incomeSplit({ income: 100, expenses: 50, transfers: 20 })).toEqual({
      spent: 0.5,
      sent: 0.2,
      kept: 0.3,
      over: false,
    })
  })

  it('scales to the outgoings when they exceed income', () => {
    const s = incomeSplit({ income: 100, expenses: 150, transfers: 50 })
    expect(s.over).toBe(true)
    expect(s.kept).toBe(0)
    expect(s.spent + s.sent).toBeCloseTo(1)
  })

  it('is null with no income', () => {
    expect(incomeSplit({ income: 0, expenses: 10, transfers: 0 })).toBeNull()
  })
})

describe('payday', () => {
  it('counts calendar days', () => {
    expect(daysBetween(at(2026, 12, 19, 23), at(2026, 12, 25, 1))).toBe(6)
    expect(daysBetween(at(2026, 12, 25), at(2026, 12, 25))).toBe(0)
  })

  it('uses this month while payday is ahead and next month once it has passed', () => {
    expect(nextPayDate({ salaryDate: 25 }, at(2026, 12, 19)).getDate()).toBe(25)
    const next = nextPayDate({ salaryDate: 25 }, at(2026, 12, 26))
    expect([next.getFullYear(), next.getMonth()]).toEqual([2027, 0])
  })

  it('pays a day-31 salary on the last working day of a short month', () => {
    // 30 Nov 2026 is a Monday.
    const d = salaryPayDate(2026, 10, 31)
    expect([d.getMonth(), d.getDate()]).toEqual([10, 30])
  })
})
