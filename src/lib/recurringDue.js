import { methodCountry } from './constants'
import { toDate } from './format'

// When a monthly recurring item actually falls due.
//
// A bill set to "the 31st" is really "month end" — Docomo takes it on the 31st
// in July, the 30th in April and the 28th in February. So the target day is
// clamped to the length of the month being asked about, never to a fixed 28,
// which would have fired three days early in every 31-day month.
export const lastDayOfMonth = (ref = new Date()) =>
  new Date(ref.getFullYear(), ref.getMonth() + 1, 0).getDate()

// The day of THIS month a "day N" item lands on.
export const dueDay = (day, ref = new Date()) =>
  Math.min(Math.max(parseInt(day, 10) || 1, 1), lastDayOfMonth(ref))

// The date to stamp on the posted record — the day the money really moves,
// not the day you happened to confirm it.
export const dateForDay = (day, ref = new Date()) =>
  new Date(ref.getFullYear(), ref.getMonth(), dueDay(day, ref))

// Has it come round yet this month? Both halves matter: the day has arrived,
// and this month's copy hasn't been posted already.
export const isDue = (r, ref = new Date(), monthKey = '') =>
  Boolean(r?.active) && r.lastGeneratedMonth !== monthKey && ref.getDate() >= dueDay(r.dayOfMonth, ref)

export const monthKeyOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`

// How many missed months are caught up at once, per item. Enough for a phone
// left in a drawer over a holiday; past that the oldest are left for you to
// add by hand rather than a year of rent appearing in one go.
export const MAX_CATCH_UP = 3

// Every month this item should have posted and has not, oldest first.
//
// Only the current month used to be checked, so a missed due window was lost
// for good: a day-31 bill posted only if the app happened to be opened between
// the 31st and the 1st. Now everything since the last posted month counts —
// or, for an item never posted, since the month it was created.
export function pendingOccurrences(r, now = new Date(), max = MAX_CATCH_UP) {
  if (!r?.active) return []
  const last = /^\d{4}-\d{2}$/.test(r.lastGeneratedMonth || '') ? r.lastGeneratedMonth : null
  const created = toDate(r.createdAt)
  const first = !last && created && !Number.isNaN(created.getTime()) ? monthKeyOf(created) : null
  const found = []
  // Newest first, so a long gap keeps the most recent months.
  for (let back = 0; found.length < max && back < 120; back += 1) {
    const ref = new Date(now.getFullYear(), now.getMonth() - back, 1)
    const key = monthKeyOf(ref)
    if (last ? key <= last : first ? key < first : back > 0) break
    const date = dateForDay(r.dayOfMonth, ref)
    if (back === 0 && now.getDate() < date.getDate()) continue // not yet this month
    found.push({ monthKey: key, date })
  }
  return found.reverse()
}

// The lastGeneratedMonth to store when a paused item is resumed: last month,
// unless it already went further. Otherwise catch-up would post the months it
// was paused for — the opposite of what pausing meant.
export function resumeMark(r, now = new Date()) {
  const previous = monthKeyOf(new Date(now.getFullYear(), now.getMonth() - 1, 1))
  const last = /^\d{4}-\d{2}$/.test(r?.lastGeneratedMonth || '') ? r.lastGeneratedMonth : null
  return last && last > previous ? last : previous
}

// The currency a recurring item's amount is in.
//   expense  — its method decides: a card is fixed, an account has its own
//   income   — the account it lands in; cash keeps the choice made on the form
//   transfer — the amount sent, which is yen
export function recurringCountry(r, accounts = []) {
  const accountCountry = (label) => {
    const a = accounts.find((x) => x.label === label)
    return a ? a.country || 'JP' : null
  }
  if (r?.kind === 'transfer') return 'JP'
  if (r?.kind === 'income') return accountCountry(r.account) || r.country || 'JP'
  return methodCountry(r?.paymentMethod) || accountCountry(r?.paymentMethod) || r?.country || 'JP'
}

// The record one occurrence posts. Null for a transfer without a rate: a
// remittance saved with exchangeRate 0 and nothing received looks like money
// that vanished, so it waits until the rate can be fetched.
export function recurringRecord(r, date, { rate = null, accounts = [] } = {}) {
  const country = recurringCountry(r, accounts)
  if (r.kind === 'income') {
    return {
      name: 'income',
      data: {
        amount: r.amount,
        source: r.source || r.label,
        gross: null,
        net: null,
        note: r.label,
        // Where it lands, so the balance moves — recurring income used to
        // name no account and moved nothing.
        account: r.account || null,
        country,
        date,
      },
    }
  }
  if (r.kind === 'transfer') {
    if (!(rate > 0)) return null
    return {
      name: 'transfers',
      data: {
        amountSent: r.amount,
        amountReceived: Math.round(r.amount * rate * 100) / 100,
        exchangeRate: rate,
        fee: r.fee || 0,
        date,
        recipient: r.recipient || 'Parents',
        method: r.method || 'Wise',
        // The account the yen leaves, so the remittance takes it off a balance.
        fromAccount: r.fromAccount || null,
        toAccount: null,
        fromCountry: 'JP',
        toCountry: 'IN',
        note: r.label,
      },
    }
  }
  return {
    name: 'expenses',
    data: {
      amount: r.amount,
      category: r.category || 'Bills',
      country,
      paymentMethod: r.paymentMethod || 'Cash',
      store: r.store || '',
      fromPlace: '',
      toPlace: '',
      note: r.label,
      date,
    },
  }
}

// The writes that post these occurrences and mark the item, as one commit.
//
// Each record's id is fixed by the item and the month, so two devices — or two
// tabs — posting the same month write the same document instead of two. Empty
// when there is nothing to post or a transfer has no rate yet.
export function postOps(r, occurrences = [], opts = {}) {
  if (!r?.id || occurrences.length === 0) return []
  const ops = []
  for (const o of occurrences) {
    const record = recurringRecord(r, o.date, opts)
    if (!record) return []
    ops.push({ op: 'set', name: record.name, id: `rec-${r.id}-${o.monthKey}`, data: record.data })
  }
  ops.push({
    op: 'update',
    name: 'recurring',
    id: r.id,
    data: { lastGeneratedMonth: occurrences[occurrences.length - 1].monthKey },
  })
  return ops
}
