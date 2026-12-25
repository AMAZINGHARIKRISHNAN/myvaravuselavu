// What the Home screen says about one month of spending.
//
// Pure functions over records the page already holds, so every figure on Home
// is testable without mounting it. YEN ONLY, through the same countryOf rule as
// every other total: rupee spending is reported beside the yen, never inside it.
import { toDate } from './format'
import { inCountry } from './money'
import { rankStores } from './stores'

const DAY_MS = 86_400_000

const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate())

const sum = (records) => records.reduce((s, r) => s + (r.amount || 0), 0)

// Day-of-month of a record, or null when its date is missing or unreadable.
function dayOf(record) {
  const d = toDate(record?.date)
  return d && !Number.isNaN(d.getTime()) ? d.getDate() : null
}

// `month` is a monthRange() result for the month on screen; `today` is the
// clock. A month in the past is complete; the current one has only run until
// today, so its averages and projections divide by the days that have passed.
export function spendingStats({ expenses = [], prevExpenses = [], month, today = new Date() }) {
  const yen = inCountry(expenses)
  const prevYen = inCountry(prevExpenses)

  const daysInMonth = month.end.getDate()
  const isCurrent =
    today.getFullYear() === month.start.getFullYear() && today.getMonth() === month.start.getMonth()
  const daysElapsed = isCurrent ? today.getDate() : daysInMonth

  const total = sum(yen)
  const prevTotal = sum(prevYen)

  // One bar per day of the month. Days still to come stay empty and are marked,
  // so the chart reads as "so far" instead of a month that went quiet.
  const byDay = Array.from({ length: daysInMonth }, (_, i) => ({
    day: i + 1,
    value: 0,
    future: isCurrent && i + 1 > daysElapsed,
    today: isCurrent && i + 1 === daysElapsed,
  }))
  for (const r of yen) {
    const day = dayOf(r)
    if (day && day <= daysInMonth) byDay[day - 1].value += r.amount || 0
  }
  const peak = byDay.reduce((best, d) => (d.value > (best?.value || 0) ? d : best), null)

  // Last month up to the same day-of-month: the fair comparison while a month
  // is still running. Comparing the 10th against all of last month would always
  // look like a saving.
  const prevSamePoint = isCurrent
    ? sum(prevYen.filter((r) => {
        const day = dayOf(r)
        return day !== null && day <= daysElapsed
      }))
    : prevTotal

  // A projection from two days of data is noise; wait for a few.
  const projected = isCurrent && daysElapsed >= 3 ? (total / daysElapsed) * daysInMonth : null

  const biggest = yen.reduce((best, r) => ((r.amount || 0) > (best?.amount || 0) ? r : best), null)

  const store = rankStores(yen, { limit: 1 })[0]

  return {
    total,
    prevTotal,
    count: yen.length,
    dailyAverage: daysElapsed > 0 ? total / daysElapsed : 0,
    spentToday: isCurrent ? byDay[daysElapsed - 1].value : null,
    byDay,
    peak: peak && peak.value > 0 ? peak : null,
    prevSamePoint,
    // Positive = spending more than last month did by this point.
    vsLastMonth: prevSamePoint > 0 ? total - prevSamePoint : null,
    projected,
    biggest: biggest && biggest.amount > 0 ? biggest : null,
    // A shop only says something once it has been visited more than once.
    topStore: store && store.count > 1 ? store : null,
  }
}

// Categories ranked by spend, each with its share of the month and how it moved
// against last month. `limit` rows are named; the rest are rolled into `others`.
// A record with no category is filed under Other rather than as "undefined".
function byCategory(records) {
  const totals = {}
  for (const r of inCountry(records)) {
    const key = r.category || 'Other'
    totals[key] = (totals[key] || 0) + (r.amount || 0)
  }
  return totals
}

export function categoryBreakdown({ expenses = [], prevExpenses = [], limit = 5 }) {
  const totals = byCategory(expenses)
  const prevTotals = byCategory(prevExpenses)
  const total = Object.values(totals).reduce((s, v) => s + v, 0)

  const rows = Object.entries(totals)
    .filter(([, amount]) => amount > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([category, amount]) => {
      const prev = prevTotals[category] || 0
      return {
        category,
        amount,
        share: total > 0 ? amount / total : 0,
        prev,
        change: prev > 0 ? (amount - prev) / prev : null,
      }
    })

  const shown = rows.slice(0, limit)
  const rest = rows.slice(limit)
  return {
    total,
    rows: shown,
    others: rest.length ? { count: rest.length, amount: rest.reduce((s, r) => s + r.amount, 0) } : null,
  }
}

// Where the month's income went: spent, sent home, kept. Shares of income, for
// the stacked bar under the headline. Null when nothing came in, because a
// share of nothing is not a number worth drawing.
export function incomeSplit({ income, expenses, transfers }) {
  if (!(income > 0)) return null
  const spent = Math.max(0, expenses)
  const sent = Math.max(0, transfers)
  const kept = Math.max(0, income - spent - sent)
  const scale = Math.max(income, spent + sent)
  return {
    spent: spent / scale,
    sent: sent / scale,
    kept: kept / scale,
    over: spent + sent > income,
  }
}

// Whole days from `today` until a date, counted on calendar days (0 = today).
export const daysBetween = (today, date) =>
  Math.round((startOfDay(date).getTime() - startOfDay(today).getTime()) / DAY_MS)
