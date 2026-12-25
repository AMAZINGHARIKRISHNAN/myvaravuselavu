// Trips: what one journey actually cost.
//
// NOT a group. A group answers "who owes whom" — members, splits, settling up.
// A trip answers "what did this cost me": one person, many categories, bounded
// in time. Modelling a trip as a one-member group would give a settle-up screen
// permanently reading "all square" and no dates to bound it with.
//
// A trip is an extra LENS on spending, never a second ledger. Every expense on
// a trip stays in the month, the budgets and the savings rate exactly as
// before — it is real money that really left. The trip only groups it.
import { toDate, startOfDay } from './format'
import { countryOf } from './money'

// An expense belongs to a trip when it SAYS it does.
//
// The alternative — "anything dated inside the trip" — quietly sweeps in the
// rent and the phone bill if they fall mid-journey, and there is no way to
// argue with it. A stored id is unambiguous and can be corrected one row at a
// time.
export const onTrip = (record, tripId) => Boolean(tripId) && record?.tripId === tripId

export function tripExpenses(expenses = [], tripId) {
  return expenses.filter((e) => onTrip(e, tripId))
}

const time = (v) => {
  const d = toDate(v)
  return d ? d.getTime() : null
}

// The last instant of the day a trip ends on.
//
// Dates are stored at noon, so "end + 24 hours" reached lunchtime the FOLLOWING
// day and quietly counted a day too many. The end date names a day, and the
// whole of that day belongs to the trip — dinner at 9pm on the last night is
// still the holiday.
const DAY = 24 * 60 * 60 * 1000
const lastInstant = (endDate) => {
  const end = toDate(endDate)
  return end ? startOfDay(end).getTime() + DAY - 1 : Infinity
}

// A trip left without an end date stops after this many days.
//
// "I don't know when I'm back" is a fair way to start a trip, but an open end
// used to mean forever: every expense logged for the rest of the year tagged
// itself to the holiday, and "Add all" offered to sweep in everything since it
// began. A month covers any real trip; a longer one can set its end date.
export const OPEN_TRIP_DAYS = 30

// The last instant an open-ended trip still counts: the end of the day
// OPEN_TRIP_DAYS after it started.
const openTripEnd = (start) => {
  const last = startOfDay(new Date(start))
  last.setDate(last.getDate() + OPEN_TRIP_DAYS)
  return last.getTime() + DAY - 1
}

// The last instant a trip covers: its end date's whole day, or the open-trip
// bound when it has none.
function tripUntil(trip) {
  const start = time(trip?.startDate)
  if (time(trip?.endDate) !== null || start === null) return lastInstant(trip?.endDate)
  return openTripEnd(start)
}

// Is this trip running today? An active trip is what lets new spending tag
// itself, which is the difference between a total you trust and one you
// remember to maintain.
export function isActive(trip, now = new Date()) {
  const start = time(trip?.startDate)
  if (start === null) return false
  const t = now.getTime()
  return t >= startOfDay(new Date(start)).getTime() && t <= tripUntil(trip)
}

// Has an open-ended trip run past its bound without being ended?
export const openTripLapsed = (trip, now = new Date()) =>
  time(trip?.startDate) !== null && time(trip?.endDate) === null && now.getTime() > tripUntil(trip)

// The end date "End trip" writes: today — or, for an open trip that has
// already lapsed, the last day it was still counting, so ending it late does
// not stretch it over the weeks it had already stopped tagging.
export function endTripDate(trip, now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12)
  const start = time(trip?.startDate)
  if (start === null) return today
  const bound = new Date(tripUntil(trip))
  const last = new Date(bound.getFullYear(), bound.getMonth(), bound.getDate(), 12)
  return last < today ? last : today
}

// The trip currently running, if any. Newest start wins when two overlap —
// the later one is the one you just began.
export function activeTrip(trips = [], now = new Date()) {
  return (
    [...trips]
      .filter((t) => isActive(t, now))
      .sort((a, b) => (time(b.startDate) ?? 0) - (time(a.startDate) ?? 0))[0] || null
  )
}

// Expenses dated inside the trip that are not yet tagged to it.
//
// Offered rather than applied: this is the list a screen shows so you can
// untick the rent before it joins the holiday. An open-ended trip offers only
// what falls inside its bound and up to today — never months of later spending.
export function untaggedInRange(expenses = [], trip, now = new Date()) {
  const start = time(trip?.startDate)
  if (start === null) return []
  const from = startOfDay(new Date(start)).getTime()
  const to =
    time(trip?.endDate) === null
      ? Math.min(tripUntil(trip), startOfDay(now).getTime() + DAY - 1)
      : tripUntil(trip)
  return expenses.filter((e) => {
    if (e.tripId) return false
    const t = time(e.date)
    return t !== null && t >= from && t <= to
  })
}

export const tagOps = (expenses = [], tripId) =>
  expenses
    .filter((e) => e.id)
    .map((e) => ({ op: 'update', name: 'expenses', id: e.id, data: { tripId } }))

// Removing a tag writes null, not a delete: the field has to exist to be
// cleared, and null reads the same as absent everywhere that checks it.
export const untagOps = (expenses = [], ids = []) =>
  expenses
    .filter((e) => e.id && ids.includes(e.id))
    .map((e) => ({ op: 'update', name: 'expenses', id: e.id, data: { tripId: null } }))

// What the trip cost, per currency.
//
// Yen and rupees are never added. A trip home spans both — the flight and the
// airport bought in yen, everything after landing in rupees — and one number
// covering both would be meaningless in either. Each currency gets its own
// total, its own categories and its own daily figure.
export function tripTotals(expenses = [], tripId) {
  const rows = tripExpenses(expenses, tripId)
  const totals = { JP: 0, IN: 0 }
  const byCategory = { JP: {}, IN: {} }
  const days = new Set()

  for (const e of rows) {
    const c = countryOf(e) === 'IN' ? 'IN' : 'JP'
    const amount = e.amount || 0
    totals[c] += amount
    const cat = e.category || 'Other'
    byCategory[c][cat] = (byCategory[c][cat] || 0) + amount
    const d = toDate(e.date)
    if (d) days.add(d.toDateString())
  }

  return { count: rows.length, totals, byCategory, daysSpent: days.size }
}

// How many days the trip covers, inclusive of both ends — "3 nights" is four
// dates on a calendar, and a per-day figure divided by the wrong one is
// quietly off by a third on a short trip.
export function tripLength(trip) {
  const start = time(trip?.startDate)
  const end = time(trip?.endDate)
  if (start === null) return 0
  if (end === null) return 1
  return Math.max(1, Math.round((end - start) / DAY) + 1)
}

// Spend per day, per currency. Divided by the LENGTH OF THE TRIP, not by the
// days you happened to spend money on: a day you paid for nothing is still a
// day of the holiday, and skipping it flatters the average.
export function perDay(trip, totals) {
  const days = tripLength(trip) || 1
  return { JP: totals.JP / days, IN: totals.IN / days }
}

// Every trip with its figures, newest first — the list screen in one call.
export function summarise(trips = [], expenses = []) {
  return [...trips]
    .map((trip) => {
      const t = tripTotals(expenses, trip.id)
      return { ...trip, ...t, perDay: perDay(trip, t.totals), days: tripLength(trip) }
    })
    .sort((a, b) => (time(b.startDate) ?? 0) - (time(a.startDate) ?? 0))
}

// ---- What it really cost ----------------------------------------------------

// Losses attached to a trip.
//
// The one cost of a journey that never shows up as an expense: an unpaid day
// off is money you did not earn, so nothing leaves an account and nothing gets
// logged. A trip counted only in spending looks cheaper than it was — by a
// day's pay, which on a long trip home is not a rounding error.
export function tripLosses(losses = [], tripId) {
  return losses.filter((l) => onTrip(l, tripId))
}

// Money spent, money not earned, and the two added — per currency.
//
// Kept apart on purpose. "I spent ¥131,080 on flights" and "the trip cost me
// ¥160,000" are different sentences and both are true; collapsing them would
// lose the one you need when looking at a bank statement.
export function trueCost(expenses = [], losses = [], tripId) {
  const spent = tripTotals(expenses, tripId).totals
  const forgone = { JP: 0, IN: 0 }

  for (const l of tripLosses(losses, tripId)) {
    const c = countryOf(l) === 'IN' ? 'IN' : 'JP'
    // paid − recovered, never negative: getting more back than you lost is a
    // gain and belongs on the other side of the Profit page.
    forgone[c] += Math.max(0, (l.paid || 0) - (l.recovered || 0))
  }

  return {
    spent,
    forgone,
    total: { JP: spent.JP + forgone.JP, IN: spent.IN + forgone.IN },
  }
}

// Attaching something to a trip from outside its dates.
//
// A flight is booked months before you fly, so the "expenses inside these
// dates" offer can never find it — and it is usually the single biggest line
// of the whole journey. Anything untagged can be searched for and attached.
export function searchUntagged(expenses = [], query = '', limit = 20) {
  const q = query.trim().toLowerCase()
  if (q.length < 2) return []
  const hit = (v) => typeof v === 'string' && v.toLowerCase().includes(q)
  return expenses
    .filter((e) => !e.tripId)
    .filter((e) => hit(e.note) || hit(e.store) || hit(e.category) || String(e.amount ?? '').includes(q))
    .sort((a, b) => (toDate(b.date)?.getTime() || 0) - (toDate(a.date)?.getTime() || 0))
    .slice(0, limit)
}

// Everything that must happen for a trip to stop existing, as ONE op list.
//
// Deleting the trip and detaching what points at it were two separate commits.
// A failure between them left expenses whose `tripId` named a trip that was
// gone — and the loss side was never detached at all, so an attached unpaid-leave
// day was orphaned every single time. Both sides are here now, and they land
// together or not at all.
//
// Order is deliberate: detachments first, the delete last. It does not matter
// for atomicity — a batch is all-or-nothing regardless — but it reads as the
// sequence a person would describe.
export function deleteTripOps(trip, expenses = [], losses = []) {
  const id = trip?.id
  if (!id) return []
  return [
    ...tripExpenses(expenses, id)
      .filter((e) => e.id)
      .map((e) => ({ op: 'update', name: 'expenses', id: e.id, data: { tripId: null } })),
    ...tripLosses(losses, id)
      .filter((l) => l.id)
      .map((l) => ({ op: 'update', name: 'losses', id: l.id, data: { tripId: null } })),
    { op: 'delete', name: 'trips', id },
  ]
}
