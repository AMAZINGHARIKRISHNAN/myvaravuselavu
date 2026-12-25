// Built once: a long history formats thousands of amounts.
const YEN = new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY' })

// With the plain yen sign. The Japanese locale uses the double-width one, which
// leaves a gap in front of every figure.
export function formatJPY(amount) {
  return YEN.format(amount || 0).replace('￥', '¥')
}

export function formatINR(amount) {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(amount || 0)
}

// Expenses logged with country 'IN' are entered in INR, everything else in JPY.
export function formatByCountry(amount, country) {
  return country === 'IN' ? formatINR(amount) : formatJPY(amount)
}

export function formatPercent(value) {
  if (!Number.isFinite(value)) return '—'
  return `${(value * 100).toFixed(1)}%`
}

export function toDate(value) {
  if (!value) return null
  if (value.toDate) return value.toDate()
  return new Date(value)
}

// Midnight of whatever day a value falls on, in LOCAL time. Reconcile points
// live at the start of their day: an anchor stamped at 23:50 would otherwise
// skip everything logged earlier that same day, and a record dated "12:00 AM"
// would land before an anchor set at noon.
export function startOfDay(value) {
  const d = value ? toDate(value) : new Date()
  if (!d || Number.isNaN(d.getTime())) return null
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

// Formats a Date/Timestamp for <input type="date"> in LOCAL time.
// (toISOString() is UTC and shows the wrong day for morning JST times.)
export function toDateInputValue(value) {
  const d = value ? toDate(value) : new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

// Parses an <input type="date"> value as a LOCAL date. If it's today, keeps the
// current time so same-day records sort in entry order; otherwise uses noon to
// stay clear of timezone edges.
//
// Null for anything that is not a real day — a cleared input is ''. It used to
// come back as an Invalid Date, which every form wrote without looking: the
// sheet closed with a success toast and the server refused the record for ever.
export function parseDateInput(str) {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(str ?? '').trim())
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const noon = new Date(y, mo - 1, d, 12)
  // Rejects 2026-02-31 rather than rolling it into March.
  if (noon.getFullYear() !== y || noon.getMonth() !== mo - 1 || noon.getDate() !== d) return null
  const now = new Date()
  const isToday = now.getFullYear() === y && now.getMonth() === mo - 1 && now.getDate() === d
  return isToday ? now : noon
}

// The date to save from a date input on a form that may be EDITING a record.
//
// Left on the same day, the record keeps its exact original moment. Rebuilding
// it from the day alone moved every edited past record to noon and every
// edited one from today to "now" — and card anchors and cash counts compare
// exact times, so a typo fix could move a balance. A different day is parsed
// as usual. Null when the input is not a real day.
export function dateFromInput(str, original) {
  if (original) {
    const d = toDate(original)
    if (d && !Number.isNaN(d.getTime()) && toDateInputValue(d) === str) {
      return typeof original?.toDate === 'function' || original instanceof Date ? original : d
    }
  }
  return parseDateInput(str)
}

// Formats a Date/Timestamp for <input type="datetime-local"> in LOCAL time
// ("YYYY-MM-DDTHH:mm"). Used where the exact moment matters — a remittance you
// want to match against the Wise confirmation, say — not just the day.
export function toDateTimeInputValue(value) {
  const d = value ? toDate(value) : new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

// Parses a datetime-local value ("YYYY-MM-DDTHH:mm") as a LOCAL Date. Falls
// back to the date-only parser if no time part is present.
export function parseDateTimeInput(str) {
  if (!str) return new Date()
  const [datePart, timePart] = str.split('T')
  if (!timePart) return parseDateInput(datePart)
  const [y, m, d] = datePart.split('-').map(Number)
  const [hh, mm] = timePart.split(':').map(Number)
  const date = new Date(y, m - 1, d, hh || 0, mm || 0)
  return Number.isNaN(date.getTime()) ? null : date
}
