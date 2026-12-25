// The tax year's dates. The seeds below are for a company employee who sends
// family support from Japan. Every one can be moved, ticked off or hidden, and
// your own can be added: those changes live in the `taxDeadlines` collection.
//
// `year` is the tax year (the year the income is earned). Several of its
// dates fall in the next calendar year.

const NTA_RETURN = 'https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/2024.htm'

const pad = (n) => String(n).padStart(2, '0')
const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`

// A deadline on a weekend moves to the next weekday (tax return rule).
function nextWeekday(day) {
  const d = new Date(`${day}T00:00:00Z`)
  while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

// [key, month, day, year offset, title, detail, tab to open, options]
const SEEDS = [
  ['check', 10, 1, 0, 'Check who will reach the yearly minimum by December', 'Open Family and look at "still needed" for each person.', 'family'],
  ['form', 11, 1, 0, 'Company year-end form', 'October to November. The dates change each year: set the day your company gives.', 'family', { soft: true }],
  ['safe', 12, 20, 0, 'Last safe week to send money', 'A transfer can take days and banks close at the year end.', 'family'],
  ['last', 12, 31, 0, 'Last day to send money that counts for this year', 'It counts in the year it was sent, not the year it arrived.', 'family'],
  ['correction', 1, 7, 1, 'Company correction deadline', 'Documents must have arrived by 18:00.', 'family', { time: '18:00', soft: true }],
  ['certificate', 1, 22, 1, 'Corrected tax certificate available', 'Compare it with your payslips in the Payslips section.', 'payslips', { soft: true }],
  ['february', 2, 25, 1, 'February salary: extra tax or refund from the correction', 'Check the year-end adjustment line on the payslip.', 'payslips', { soft: true }],
  ['return', 3, 15, 1, 'Tax return deadline', 'Only needed if you file a return, for example for medical costs or a missed deduction.', 'save', { weekday: true, source: NTA_RETURN }],
  ['resident', 6, 1, 1, 'Resident tax for this year starts on the June payslip', 'It is taken monthly from June to the next May.', 'overview', { soft: true }],
]

export function seedDeadlines(year) {
  return SEEDS.map(([key, m, d, offset, title, detail, tab, more = {}]) => {
    const day = iso(year + offset, m, d)
    return { id: `${year}-${key}`, key, year, date: more.weekday ? nextWeekday(day) : day, time: more.time || null, title, detail, tab, soft: Boolean(more.soft), source: more.source || null, seeded: true }
  })
}

// The next payday, as a reminder to send support and attach the receipt.
export function paydayDeadline(year, salaryDay, today) {
  const n = Number(salaryDay)
  if (!Number.isInteger(n) || n < 1 || n > 31 || !today.startsWith(String(year))) return null
  const [y, m, d] = today.split('-').map(Number)
  const last = (yy, mm) => new Date(Date.UTC(yy, mm, 0)).getUTCDate()
  let month = m
  if (d > Math.min(n, last(y, m))) month += 1
  if (month > 12) return null
  const date = iso(y, month, Math.min(n, last(y, month)))
  return { id: `${year}-payday-${pad(month)}`, key: 'payday', year, date, time: null, title: 'Payday: send family support and attach the receipt', detail: 'Sending each month keeps you on track for the yearly minimum.', tab: 'family', soft: false, source: null, seeded: true, repeats: true }
}

// Seeds with your saved changes on top, plus your own, sorted by date.
export function mergeDeadlines(year, saved = [], { salaryDay = null, today } = {}) {
  const mine = new Map(saved.filter((s) => s.year === year).map((s) => [s.id, s]))
  const seeds = [...seedDeadlines(year), paydayDeadline(year, salaryDay, today)].filter(Boolean)
  const merged = seeds.map((s) => {
    const m = mine.get(s.id)
    mine.delete(s.id)
    return m ? { ...s, date: m.on || s.date, time: m.time ?? s.time, title: m.title || s.title, done: m.done === true, hidden: m.hidden === true, edited: Boolean(m.on && m.on !== s.date) } : { ...s, done: false, hidden: false }
  })
  const custom = [...mine.values()].filter((m) => m.custom && m.on && m.title).map((m) => ({ id: m.id, key: 'custom', year, date: m.on, time: m.time || null, title: m.title, detail: m.detail || '', tab: null, soft: false, source: null, seeded: false, custom: true, done: m.done === true, hidden: false }))
  return [...merged, ...custom].filter((d) => !d.hidden).sort((a, b) => a.date.localeCompare(b.date))
}

const dayNumber = (day) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) / 86400000
export const daysLeft = (date, today) => dayNumber(date) - dayNumber(today)

// green done, amber action needed, red urgent. 'later' is plain.
export function urgency(deadline, today) {
  if (deadline.done) return 'done'
  const left = daysLeft(deadline.date, today)
  if (left < 0) return 'late'
  if (left <= 7) return 'urgent'
  if (left <= 30) return 'soon'
  return 'later'
}

export function leftText(deadline, today) {
  if (deadline.done) return 'Done'
  const left = daysLeft(deadline.date, today)
  if (left < 0) return `${-left} day${left === -1 ? '' : 's'} ago`
  if (left === 0) return 'Today'
  return `${left} day${left === 1 ? '' : 's'} left`
}

// The one to act on: the nearest date from today on that is not done. A date
// that has passed stays in the list, marked late, but is no longer "next".
export function nextDeadline(list, today) {
  return list.find((d) => !d.done && daysLeft(d.date, today) >= 0) || null
}

// A calendar file (.ics) with one all-day event per date not yet done.
const esc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1')
const compact = (day) => day.replace(/-/g, '')
const dayAfter = (day) => new Date(dayNumber(day) * 86400000 + 86400000).toISOString().slice(0, 10)

export function deadlinesIcs(list, { stamp = new Date() } = {}) {
  const at = stamp.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
  const events = list
    .filter((d) => !d.done)
    .flatMap((d) => [
      'BEGIN:VEVENT',
      `UID:${d.id}@myvaravuselavu`,
      `DTSTAMP:${at}`,
      `DTSTART;VALUE=DATE:${compact(d.date)}`,
      `DTEND;VALUE=DATE:${compact(dayAfter(d.date))}`,
      `SUMMARY:${esc(`Tax: ${d.title}${d.time ? ` (${d.time})` : ''}`)}`,
      ...(d.detail ? [`DESCRIPTION:${esc(d.detail)}`] : []),
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${esc(d.title)}`,
      'TRIGGER:-P1D',
      'END:VALARM',
      'END:VEVENT',
    ])
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//MyVaravuSelavu//Tax//EN', 'CALSCALE:GREGORIAN', ...events, 'END:VCALENDAR'].join('\r\n') + '\r\n'
}

// What is saved for one deadline. A seeded one keeps only what you changed.
// The day is saved as `on`: `date` is the field every collection is sorted by.
export function deadlineRecord(deadline, changes) {
  const out = { year: deadline.year, done: Boolean(changes.done ?? deadline.done) }
  const date = changes.date ?? deadline.date
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) out.on = date
  if (deadline.custom || changes.custom) {
    out.custom = true
    out.title = String(changes.title ?? deadline.title ?? '').trim().slice(0, 120)
    out.detail = String(changes.detail ?? deadline.detail ?? '').trim().slice(0, 300)
  }
  if (changes.hidden) out.hidden = true
  return out
}
