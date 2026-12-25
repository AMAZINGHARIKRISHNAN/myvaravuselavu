// Payments that come back every month, found in your own records.
//
// The same name, the same amount, the same way of paying, once a month, three
// times running. Anything looser guesses: two coffees a month at one price are
// a habit, not a bill, and a bill that changes its amount is better added by
// hand. Nothing is created here; Home asks first (see MonthlyFound.jsx).
import { isRouteCategory } from './route'
import { toDate } from './format'
import { countryOf } from './money'
import { monthKeyOf } from './recurringDue'
import { normalizeStore, storeKey } from './stores'

const TIMES = 3
// A due date slips a little: a weekend, a short month.
const MIN_GAP = 25
const MAX_GAP = 37
// Seen this recently, or it has stopped.
const FRESH_DAYS = 40

const daysBetween = (a, b) => Math.round((b - a) / 86400000)

// The shop, or your own note when there is none (rent often has only a note).
const nameOf = (e) => normalizeStore(e.store) || normalizeStore(e.note)

// 31, 30, 31 is “the last day”. Otherwise the day it fell on most often, and
// the latest one when every time was different.
function usualDay(dates) {
  const lastDay = (d) => new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate() === d.getDate()
  if (dates.every(lastDay)) return 31
  const days = dates.map((d) => d.getDate())
  const times = (day) => days.filter((x) => x === day).length
  return [...days].reverse().sort((a, b) => times(b) - times(a))[0]
}

// Newest first. `recurring` holds what is already monthly, paused ones too;
// `dismissed` the keys you said no to.
export function findMonthlyPayments(expenses = [], { recurring = [], dismissed = [], today = new Date() } = {}) {
  const groups = new Map()
  for (const e of expenses) {
    const label = nameOf(e)
    const date = toDate(e.date)
    // Commute fares and what a monthly item posted itself are already handled.
    if (!storeKey(label) || !(e.amount > 0) || !date || Number.isNaN(date.getTime()) || date > today) continue
    if (e.commuteTripId || isRouteCategory(e.category) || String(e.id).startsWith('rec-')) continue
    const country = countryOf(e)
    const key = [storeKey(label), e.amount, e.paymentMethod || '', country].join('|')
    const list = groups.get(key) || []
    list.push({ e, date, label, country })
    groups.set(key, list)
  }

  const known = recurring.filter((r) => (r.kind || 'expense') === 'expense')
  const isKnown = (label, e) =>
    known.some(
      (r) =>
        [r.label, r.store].some((n) => n && storeKey(n) === storeKey(label)) ||
        (r.amount === e.amount && r.paymentMethod === e.paymentMethod)
    )

  const found = []
  for (const [key, list] of groups) {
    if (list.length < TIMES || dismissed.includes(key)) continue
    const last = list.sort((a, b) => a.date - b.date).slice(-TIMES)
    const gaps = last.slice(1).map((x, i) => daysBetween(last[i].date, x.date))
    if (gaps.some((g) => g < MIN_GAP || g > MAX_GAP)) continue
    const { e, date, label, country } = last.at(-1)
    if (daysBetween(date, today) > FRESH_DAYS || isKnown(label, e)) continue
    found.push({
      key,
      label,
      amount: e.amount,
      country,
      times: list.length,
      day: usualDay(last.map((x) => x.date)),
      date,
      paymentMethod: e.paymentMethod || 'Cash',
      category: e.category || 'Bills',
      store: normalizeStore(e.store),
    })
  }
  return found.sort((a, b) => b.date - a.date)
}

// The monthly item one of these becomes. It asks on Home each month rather than
// adding itself, and starts after the last time it was seen.
export const asRecurring = (p) => ({
  kind: 'expense',
  label: p.label,
  amount: p.amount,
  dayOfMonth: p.day,
  active: true,
  autoPost: false,
  lastGeneratedMonth: monthKeyOf(p.date),
  category: p.category,
  paymentMethod: p.paymentMethod,
  country: p.country,
  store: p.store,
})
