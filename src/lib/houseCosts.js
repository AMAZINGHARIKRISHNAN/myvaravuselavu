// What the house costs: rent and the four bills, and nothing else.
//
// Food is not a house cost here, and neither is anything bought for the house.
// What counts is what keeps a roof on and the lights on:
//
//   rent         the company-housing line on a payslip (社宅使用料, 家賃, 寮費),
//                or an expense filed under Bills (or Other) that says rent
//   electricity, gas, water, internet
//                an expense filed under Bills: a bill read from a photo carries
//                `utility` (dates and usage); an older one is recognised by its
//                shop name and counts for money only
//
// Nothing here writes or fetches. Weather comes in as a plain { day: °C } map.
import { addDays, daysBetween, isoDay, KIND_LABEL, KIND_UNIT, UTILITY_KINDS } from './billRead'
import { toDate, toDateInputValue } from './format'
import { netOf } from './payslipAnalysis'
import { slipKind, slipLines } from './payslipBook'
import { mirrorEditOps } from './sharedGroups'

export const HOUSE_KINDS = ['rent', ...UTILITY_KINDS]

// ---- What counts --------------------------------------------------------------

const RENT_JA = /社宅|家賃|寮費|住宅使用/
const RENT_EN = /\brent\b|dormitory|company housing/i

// A payslip DEDUCTION that is rent. 住宅手当 (housing allowance) is a payment,
// not a deduction, so it is never read here.
export const isRentLine = (line) => RENT_JA.test(String(line?.ja || '')) || RENT_EN.test(String(line?.en || ''))

const NAME_KINDS = [
  ['rent', /\brent\b|家賃|yachin|社宅|管理費|kanrihi/i],
  ['electricity', /electric|電力|電気|でんき|denki|tepco|kepco/i],
  ['gas', /\bgas\b|ガス|propane|プロパン/i],
  ['water', /water|水道|suido|suidou/i],
  ['internet', /internet|wi-?fi|hikari|broadband|nuro|softbank air|fibre|fiber|インターネット|光回線/i],
]

export function kindFromName(name) {
  const s = String(name || '')
  return NAME_KINDS.find(([, re]) => re.test(s))?.[0] || null
}

// Only Bills is read by name, so a "Gas station" filed under Transport stays
// petrol. Rent is also accepted under Other, where it was often put before.
export function houseKindOf(expense) {
  if (UTILITY_KINDS.includes(expense?.utility?.kind)) return expense.utility.kind
  const name = `${expense?.store || ''} ${expense?.note || ''}`
  if (expense?.category === 'Bills') return kindFromName(name)
  if (expense?.category === 'Other') return kindFromName(name) === 'rent' ? 'rent' : null
  return null
}

const dayOf = (value) => {
  const d = toDate(value)
  return d && !Number.isNaN(d.getTime()) ? toDateInputValue(d) : null
}

// Every house cost as one list: { id, kind, amount, period, day, company, utility, source }.
export function houseItems({ expenses = [], slips = [] } = {}) {
  const items = []
  for (const slip of slips) {
    if (slipKind(slip) === 'bonus' || !slip?.period) continue
    const amount = slipLines(slip, 'deductions')
      .filter(isRentLine)
      .reduce((s, l) => s + l.amount, 0)
    if (amount > 0) {
      items.push({ id: `slip-${slip.id || slip.period}`, kind: 'rent', amount, period: slip.period, day: null, company: 'From your payslip', utility: null, source: 'payslip' })
    }
  }
  for (const e of expenses) {
    if ((e?.country || 'JP') !== 'JP') continue
    const kind = houseKindOf(e)
    const amount = Number(e?.amount)
    if (!kind || !(amount > 0)) continue
    const day = dayOf(e.date)
    // Counted in the month it was PAID, as History and Reports count it, so the
    // two never disagree. The bill's own month stays on `utility.period`.
    const period = day?.slice(0, 7)
    if (!period) continue
    items.push({ id: e.id, kind, amount, period, day, company: e.store || KIND_LABEL[kind], utility: e.utility || null, source: 'expense' })
  }
  return items
}

// ---- Months ------------------------------------------------------------------

export const periodOf = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`

export function shiftPeriod(period, n) {
  const [y, m] = period.split('-').map(Number)
  const d = new Date(y, m - 1 + n, 1)
  return periodOf(d)
}

// n months, oldest first, ending at `end`.
export const monthList = (end, n) => Array.from({ length: n }, (_, i) => shiftPeriod(end, i - n + 1))

const sum = (list) => list.reduce((s, v) => s + (v || 0), 0)

export function houseMonths(items, { end = periodOf(), months = 12 } = {}) {
  return monthList(end, months).map((period) => {
    const row = { period, total: 0 }
    for (const k of HOUSE_KINDS) row[k] = 0
    for (const i of items) {
      if (i.period !== period) continue
      row[i.kind] += i.amount
      row.total += i.amount
    }
    return row
  })
}

// This month, last month, the usual month, and the year by kind.
//
// The usual month is the average of the past twelve that have anything in
// them. Months with nothing are left out: they mean "not logged", not "free".
export function houseSummary(items, { now = new Date() } = {}) {
  const thisPeriod = periodOf(now)
  const lastPeriod = shiftPeriod(thisPeriod, -1)
  const total = (p) => sum(items.filter((i) => i.period === p).map((i) => i.amount))
  const past = monthList(lastPeriod, 12).filter((p) => items.some((i) => i.period === p))
  const year = String(now.getFullYear())
  const yearItems = items.filter((i) => i.period.startsWith(year))
  return {
    thisMonth: { period: thisPeriod, total: total(thisPeriod) },
    lastMonth: { period: lastPeriod, total: total(lastPeriod) },
    average: past.length ? Math.round(sum(past.map(total)) / past.length) : null,
    monthsCounted: past.length,
    year,
    yearTotal: sum(yearItems.map((i) => i.amount)),
    byKind: Object.fromEntries(HOUSE_KINDS.map((k) => [k, sum(yearItems.filter((i) => i.kind === k).map((i) => i.amount))])),
  }
}

// How much of the take-home pay the house took, over the months that have
// both a payslip and a house cost. Null when there is nothing to compare.
export function shareOfPay(items, slips, { end = periodOf(), months = 12 } = {}) {
  const keys = new Set(monthList(end, months))
  const net = new Map()
  for (const s of slips) {
    if (!keys.has(s?.period)) continue
    const n = netOf(s)
    if (Number.isFinite(n) && n > 0) net.set(s.period, (net.get(s.period) || 0) + n)
  }
  let house = 0
  let pay = 0
  let counted = 0
  for (const [period, n] of net) {
    const h = sum(items.filter((i) => i.period === period).map((i) => i.amount))
    if (h <= 0) continue
    house += h
    pay += n
    counted++
  }
  return counted ? { share: house / pay, house, pay, months: counted } : null
}

// ---- Bills ---------------------------------------------------------------------

// The bills of one kind that were read from paper (they have dates), oldest first.
export function billsOf(items, kind) {
  return items
    .filter((i) => i.kind === kind && i.utility?.from && i.utility?.to && i.utility?.days > 0)
    .sort((a, b) => a.utility.to.localeCompare(b.utility.to))
}

const perDay = (b) => b.amount / b.utility.days
const usagePerDay = (b) => (b.utility.usage > 0 ? b.utility.usage / b.utility.days : null)
const unitPrice = (b) => (b.utility.usage > 0 ? b.amount / b.utility.usage : null)

// The bill about a year before this one: its period ended 330–400 days earlier.
export function lastYearBill(bill, bills) {
  let best = null
  for (const b of bills) {
    const gap = daysBetween(b.utility.to, bill.utility.to)
    if (gap == null || gap < 330 || gap > 400) continue
    if (!best || Math.abs(gap - 365) < Math.abs(daysBetween(best.utility.to, bill.utility.to) - 365)) best = b
  }
  return best
}

// Why the bill changed, in yen, split three ways that add up EXACTLY:
//
//   amount = days × usage-per-day × price-per-unit
//
//   days    the period was longer or shorter
//   usage   you used more or less each day
//   price   each kWh or m³ cost more or less (rates, fuel adjustment, levies)
//
// A bill with no usage (internet, or one typed in) splits into days and price.
export function explainChange(cur, prev) {
  const change = cur.amount - prev.amount
  const d1 = cur.utility.days
  const d0 = prev.utility.days
  if (cur.utility.usage > 0 && prev.utility.usage > 0) {
    const u0 = usagePerDay(prev)
    const u1 = usagePerDay(cur)
    const p0 = unitPrice(prev)
    const p1 = unitPrice(cur)
    const days = (d1 - d0) * u0 * p0
    const usage = d1 * (u1 - u0) * p0
    return { change, days, usage, price: change - days - usage, usagePct: u1 / u0 - 1, pricePct: p1 / p0 - 1 }
  }
  const days = (d1 - d0) * perDay(prev)
  return { change, days, usage: null, price: change - days, usagePct: null, pricePct: perDay(cur) / perDay(prev) - 1 }
}

export function billStats(bill, bills) {
  const i = bills.findIndex((b) => b.id === bill.id)
  const previous = i > 0 ? bills[i - 1] : null
  const lastYear = lastYearBill(bill, bills)
  return {
    perDay: perDay(bill),
    usagePerDay: usagePerDay(bill),
    unitPrice: unitPrice(bill),
    previous,
    why: previous ? explainChange(bill, previous) : null,
    lastYear,
    // The paper often prints last year's usage for the same month. A bill of
    // our own from then wins, because its days are known too.
    lastYearUsage: lastYear?.utility?.usage ?? bill.utility.lastYearUsage ?? null,
  }
}

// ---- Weather -----------------------------------------------------------------

// Mean temperature over a period, and how much heating and cooling it called for.
//
//   heating   degree-days below 18 °C: each day at 8 °C adds 10
//   cooling   degree-days above 24 °C
//
// Null unless at least 80% of the days have a temperature: a mean over half a
// period says nothing. A missing day may be filled from the same date a year
// earlier (`fillFromLastYear`), which is how the next bill's weeks beyond the
// 16-day forecast are given a likely temperature.
export function periodWeather(temps, from, to, { fillFromLastYear = false } = {}) {
  const n = daysBetween(from, to)
  if (n == null || n < 0 || !temps) return null
  const values = []
  for (let i = 0; i <= n; i++) {
    const day = addDays(from, i)
    let t = temps[day]
    if (!Number.isFinite(t) && fillFromLastYear) t = temps[`${Number(day.slice(0, 4)) - 1}${day.slice(4)}`]
    if (Number.isFinite(t)) values.push(t)
  }
  if (values.length < 0.8 * (n + 1)) return null
  return {
    mean: sum(values) / values.length,
    heating: sum(values.map((t) => Math.max(0, 18 - t))),
    cooling: sum(values.map((t) => Math.max(0, t - 24))),
    days: values.length,
  }
}

// What the weather asks of each bill, per day. Electricity heats AND cools
// (an air conditioner does both); gas heats water and rooms; water and the
// internet do not follow the weather enough to say.
export function weatherLoad(kind, w) {
  if (!w) return null
  if (kind === 'electricity') return (w.heating + w.cooling) / w.days
  if (kind === 'gas') return w.heating / w.days
  return null
}

const yen = (v) => `¥${Math.round(Math.abs(v)).toLocaleString('en-US')}`
const pct = (v) => `${Math.round(Math.abs(v) * 100)}%`
const deg = (v) => `${v.toFixed(1)}°C`

// Plain sentences for the change, biggest reason first. `wCur` and `wPrev`
// are periodWeather() results, or null when the city or the data is missing.
export function whySentences(kind, why, wCur, wPrev, unit = '') {
  if (!why) return []
  const out = []
  const parts = [
    ['usage', why.usage],
    ['price', why.price],
    ['days', why.days],
  ].filter(([, v]) => v != null && Math.abs(v) >= 1)
  parts.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
  for (const [part, v] of parts) {
    const up = v > 0
    if (part === 'usage') {
      out.push(`You used ${pct(why.usagePct)} ${up ? 'more' : 'less'} ${unit ? `${unit} ` : ''}each day: ${up ? '+' : '−'}${yen(v)}.`)
    } else if (part === 'price') {
      const what = why.usage == null ? 'per day' : `per ${unit || 'unit'}`
      out.push(`The price ${what} went ${up ? 'up' : 'down'} ${pct(why.pricePct)}: ${up ? '+' : '−'}${yen(v)}.`)
    } else {
      out.push(`The bill covered ${up ? 'more' : 'fewer'} days: ${up ? '+' : '−'}${yen(v)}.`)
    }
  }
  const loadNow = weatherLoad(kind, wCur)
  const loadBefore = weatherLoad(kind, wPrev)
  if (loadNow != null && loadBefore != null) {
    const diff = wCur.mean - wPrev.mean
    const usageUp = (why.usage ?? 0) > 0
    if (loadNow - loadBefore > 1) {
      const cause = wCur.cooling / wCur.days > wPrev.cooling / wPrev.days + 0.5 ? 'hotter' : 'colder'
      const means = `${deg(wCur.mean)} on average, against ${deg(wPrev.mean)}`
      const effect =
        kind === 'gas'
          ? 'Hot water and heating need more gas when it is cold'
          : cause === 'hotter'
            ? 'The air conditioner works harder to cool'
            : 'Heating works harder'
      out.push(`It was ${Math.abs(diff).toFixed(1)}°C ${cause} (${means}). ${effect}.${usageUp ? ' That is the likely reason you used more.' : ''}`)
    } else if (loadBefore - loadNow > 1) {
      out.push(`The weather was milder (${deg(wCur.mean)} on average, against ${deg(wPrev.mean)}), so less ${kind === 'gas' ? 'heating and hot water' : 'heating or cooling'} was needed.`)
    } else if (usageUp) {
      out.push(`The weather was about the same (${deg(wCur.mean)}), so the extra use came from the home, not the weather.`)
    }
  }
  return out
}

// ---- The next bill -------------------------------------------------------------

const median = (list) => {
  const s = [...list].sort((a, b) => a - b)
  return s.length ? s[Math.floor((s.length - 1) / 2)] : null
}

// Least squares y = a + b·x. Null when x barely moves (nothing to learn).
export function fitLine(points) {
  if (points.length < 3) return null
  const mx = sum(points.map((p) => p.x)) / points.length
  const my = sum(points.map((p) => p.y)) / points.length
  const sxx = sum(points.map((p) => (p.x - mx) ** 2))
  if (sxx < 0.5 * points.length) return null
  const b = sum(points.map((p) => (p.x - mx) * (p.y - my))) / sxx
  const slope = Math.max(0, b) // the weather never makes a bill cheaper by being harsher
  const a = my - slope * mx
  const rmse = Math.sqrt(sum(points.map((p) => (p.y - (a + slope * p.x)) ** 2)) / points.length)
  return { a, b: slope, rmse, mean: my }
}

// A guess at the next bill, and how it was made:
//
//   weather     three or more bills with weather: usage per day follows the
//               heating/cooling the weather called for, and the next period's
//               weather is the forecast, then the same dates last year
//   last year   the bill from about a year before the next period, its use per day
//   last bill   the most recent use per day
//
// Price is the most recent price per unit. Internet is flat: the last bill.
export function predictNext(kind, bills, temps) {
  const last = bills.at(-1)
  if (!last) return null
  const days = Math.round(median(bills.slice(-6).map((b) => b.utility.days))) || 30
  const from = addDays(last.utility.to, 1)
  const to = addDays(from, days - 1)
  if (!isoDay(from) || !isoDay(to)) return null
  if (kind === 'internet' || !(last.utility.usage > 0)) {
    return { kind, from, to, days, amount: Math.round(perDay(last) * days), low: null, high: null, basis: 'last bill', usage: null }
  }
  const price = unitPrice(last)
  let use = usagePerDay(last)
  let basis = 'last bill'
  let spread = 0.2
  const next = periodWeather(temps, from, to, { fillFromLastYear: true })
  const nextLoad = weatherLoad(kind, next)
  const points = bills
    .filter((b) => b.utility.usage > 0)
    .map((b) => ({ x: weatherLoad(kind, periodWeather(temps, b.utility.from, b.utility.to)), y: usagePerDay(b) }))
    .filter((p) => p.x != null)
  const fit = nextLoad != null ? fitLine(points) : null
  if (fit) {
    use = Math.max(0, fit.a + fit.b * nextLoad)
    basis = 'weather'
    spread = Math.min(0.3, Math.max(0.08, fit.rmse / Math.max(fit.mean, 1e-9)))
  } else {
    const before = bills.find((b) => {
      const gap = daysBetween(b.utility.to, to)
      return b.utility.usage > 0 && gap != null && gap >= 330 && gap <= 400
    })
    if (before) {
      use = usagePerDay(before)
      basis = 'last year'
      spread = 0.15
    }
  }
  const usage = use * days
  const amount = Math.round(usage * price)
  return {
    kind,
    from,
    to,
    days,
    usage,
    amount,
    low: Math.round(amount * (1 - spread)),
    high: Math.round(amount * (1 + spread)),
    basis,
    weather: next,
  }
}

// ---- Saving a bill ---------------------------------------------------------------

// The payment this bill belongs to, if it is already in the app:
//
//   same    this bill was uploaded before (same kind and dates): updated
//   exact   a payment of the same amount, within 25 days of the due date (or
//           the period end), that has no bill yet: the bill joins it
//   near    a payment of the SAME KIND (by its shop or note: "Electricity",
//           "Kyushu Electric") within 25 days, of a different amount. Usually
//           a monthly payment logged automatically with a guessed amount: the
//           bill sets it to the real one
//
// → { expense, how } or null. Either way the money is counted once, in History
// and here alike. The review sheet says which payment was found, and "near"
// can be refused there (it is a guess about which payment paid this bill).
export function findBillMatch(expenses, bill) {
  const same = expenses.find(
    (e) => bill.from && e?.utility?.kind === bill.kind && e.utility.from === bill.from && e.utility.to === bill.to
  )
  if (same) return { expense: same, how: 'same' }
  const ref = bill.dueDate || bill.to
  if (!ref || !bill.kind) return null
  const gapOf = (e) => Math.abs(daysBetween(dayOf(e.date), ref) ?? Infinity)
  const open = expenses
    .filter((e) => e && !e.utility && (e.country || 'JP') === 'JP' && gapOf(e) <= 25)
    .sort((a, b) => gapOf(a) - gapOf(b))
  // A payment that names another kind (the gas, when this is electricity) is
  // never this bill, whatever its amount.
  const fits = (e) => [null, bill.kind].includes(houseKindOf(e))
  const exact = open.find(
    (e) =>
      fits(e) &&
      Math.abs(Number(e.amount) - bill.amount) <= 1 &&
      (e.category === 'Bills' || e.category === 'Other' || houseKindOf(e) === bill.kind)
  )
  if (exact) return { expense: exact, how: 'exact' }
  const near = open.find((e) => houseKindOf(e) === bill.kind)
  return near ? { expense: near, how: 'near' } : null
}

export function utilityOf(bill) {
  return {
    kind: bill.kind,
    from: bill.from || null,
    to: bill.to || null,
    days: bill.days || null,
    usage: bill.usage ?? null,
    unit: bill.unit || '',
    lastYearUsage: bill.lastYearUsage ?? null,
    dueDate: bill.dueDate || null,
    period: bill.period || null,
  }
}

const shortDay = (iso) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

// What History shows under the payment: "Electricity bill, 10 Nov – 9 Dec, 312 kWh".
export function billNote(bill) {
  const parts = [`${KIND_LABEL[bill.kind]} bill`]
  if (isoDay(bill.from) && isoDay(bill.to)) parts.push(`${shortDay(bill.from)} – ${shortDay(bill.to)}`)
  if (bill.usage > 0 && bill.unit) parts.push(`${Number(bill.usage.toFixed(1)).toLocaleString('en-US')} ${bill.unit}`)
  return parts.join(', ')
}

// → { ops, joined, how }. `joined` is the payment the bill was attached to.
//
// `separate`: the person said the payment found is not this bill's ("near"
// only; an exact match or the same bill is never refused).
export function billSaveOps(bill, { expenses = [], paymentMethod, date, separate = false } = {}) {
  const utility = utilityOf(bill)
  const found = findBillMatch(expenses, bill)
  const match = found && !(separate && found.how === 'near') ? found : null
  if (match) {
    const { expense, how } = match
    const data = { utility }
    // The bill is the real amount: a re-upload may correct it, and a payment
    // logged with a guessed amount takes it. An exact match keeps its own.
    if (how !== 'exact') data.amount = bill.amount
    if (!expense.store && bill.company) data.store = bill.company
    if (!expense.note) data.note = billNote(bill)
    if (expense.category !== 'Bills') data.category = 'Bills'
    return { ops: [{ op: 'update', name: 'expenses', id: expense.id, data }], joined: expense, how }
  }
  return {
    ops: [
      {
        op: 'set',
        name: 'expenses',
        data: {
          amount: bill.amount,
          category: 'Bills',
          country: 'JP',
          paymentMethod,
          store: bill.company || KIND_LABEL[bill.kind],
          fromPlace: '',
          toPlace: '',
          note: billNote(bill),
          date,
          utility,
        },
      },
    ],
    joined: null,
    how: null,
  }
}

// ---- Editing a saved bill --------------------------------------------------------

// A saved bill → what the sheet edits: the bill, the card and the day it was paid.
export function billDraftOf(expense) {
  const u = expense?.utility || {}
  return {
    bill: {
      kind: u.kind || null,
      company: expense?.store || '',
      amount: Number(expense?.amount) || null,
      from: u.from || null,
      to: u.to || null,
      days: u.days || null,
      usage: u.usage ?? null,
      unit: u.unit || KIND_UNIT[u.kind] || '',
      lastYearUsage: u.lastYearUsage ?? null,
      dueDate: u.dueDate || null,
      period: u.period || null,
    },
    paymentMethod: expense?.paymentMethod || '',
    date: dayOf(expense?.date) || '',
  }
}

const NOTE_MADE_HERE = /^(Electricity|Gas|Water|Internet) bill\b/

// The edit as writes on the payment itself, so History shows the same thing.
// A payment shared with a household group changes there too (the split is
// worked out from it). A note the app wrote follows the bill; your own stays.
export function billEditOps(expense, bill, { paymentMethod, date }) {
  const payload = {
    amount: bill.amount,
    category: 'Bills',
    store: bill.company || KIND_LABEL[bill.kind],
    paymentMethod,
    date,
    utility: utilityOf(bill),
  }
  if (!expense.note || NOTE_MADE_HERE.test(expense.note)) payload.note = billNote(bill)
  return mirrorEditOps({ expenseId: expense.id, groupEntryId: expense.groupEntryId, payload, item: payload.note || expense.note || payload.store })
}

// Bills still to be paid in the next month, soonest first.
export function dueSoon(items, today, { within = 31 } = {}) {
  return items
    .filter((i) => {
      const gap = daysBetween(today, i.utility?.dueDate)
      return gap != null && gap >= 0 && gap <= within
    })
    .sort((a, b) => a.utility.dueDate.localeCompare(b.utility.dueDate))
}
