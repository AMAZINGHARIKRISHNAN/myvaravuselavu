// Every payslip as one book: what each line came to, month by month and year
// by year, how much of it went to the government, and why take-home moved.
//
// NO AI IN THIS FILE. The slips were read (on the phone, or by Gemini and then
// checked); everything here is plain sums over what was saved.
import { netOf, grossOf } from './payslipAnalysis'
import { LINE_LABELS } from './payslip'
import { englishFor, lineGroup, lineKey } from './payslipTerms'

export const slipKind = (slip) => (slip?.kind === 'bonus' ? 'bonus' : 'salary')

// A slip's column: its month, and "-bonus" for a bonus paid that month.
export const slipColumn = (slip) => `${slip?.period}${slipKind(slip) === 'bonus' ? '-bonus' : ''}`

// The lines of one side of a slip. Slips saved before every line was kept
// stored fixed keys (health, pension…) in a map; those read as lines too.
export function slipLines(slip, side) {
  const list = slip?.[side]
  if (Array.isArray(list)) return list.filter((l) => l?.ja && Number.isFinite(l.amount))
  const map = side === 'payments' ? slip?.allowances : side === 'deductions' ? slip?.deductions : null
  return Object.entries(map || {})
    .filter(([, v]) => Number.isFinite(v) && v !== 0)
    .map(([k, amount]) => ({ ja: LINE_LABELS[k]?.ja || k, en: LINE_LABELS[k]?.en || k, amount }))
}

const sum = (lines) => lines.reduce((s, l) => s + (l.amount || 0), 0)

// What one slip comes to.
//
//   tax         income tax and resident tax (and the year-end adjustment)
//   social      health, care, pension, employment insurance
//   government  the two together: everything the state took
//   other       deductions that are not tax: company housing, union, savings
export function slipFigures(slip) {
  const deductions = slipLines(slip, 'deductions')
  const of = (group) => sum(deductions.filter((l) => lineGroup(l.ja, l.en) === group))
  const tax = of('tax')
  const social = of('social')
  const other = of('other')
  const gross = grossOf(slip) ?? sum(slipLines(slip, 'payments'))
  const net = netOf(slip) ?? gross - tax - social - other
  return { gross, net, tax, social, other, government: tax + social, deductions: tax + social + other }
}

const yearOf = (slip) => Number(String(slip?.period || '').slice(0, 4)) || null

// The years that have slips, newest first.
export const slipYears = (slips = []) =>
  [...new Set(slips.map(yearOf).filter(Boolean))].sort((a, b) => b - a)

// One year in figures. Bonus slips count in every total (it is all pay, and
// all taxed) and are also shown on their own.
export function yearTotals(slips = [], year) {
  const mine = slips.filter((s) => yearOf(s) === year)
  const total = { year, slips: mine.length, months: 0, gross: 0, net: 0, tax: 0, social: 0, other: 0, government: 0, bonusGross: 0, bonusNet: 0, bonuses: 0 }
  const months = new Set()
  for (const slip of mine) {
    const f = slipFigures(slip)
    for (const k of ['gross', 'net', 'tax', 'social', 'other', 'government']) total[k] += f[k] || 0
    if (slipKind(slip) === 'bonus') {
      total.bonusGross += f.gross || 0
      total.bonusNet += f.net || 0
      total.bonuses += 1
    } else {
      months.add(slip.period)
    }
  }
  total.months = months.size
  total.governmentPct = total.gross > 0 ? total.government / total.gross : null
  total.netPct = total.gross > 0 ? total.net / total.gross : null
  return total
}

// One bar per month of the year: take-home, tax, insurance and other
// deductions, which stack to what was earned. A bonus paid that month is in
// the same bar, and also given on its own so the bar can say so.
export function monthBars(slips = [], year) {
  const byMonth = new Map()
  for (const slip of slips) {
    if (yearOf(slip) !== year) continue
    const f = slipFigures(slip)
    const bar = byMonth.get(slip.period) || { period: slip.period, net: 0, tax: 0, social: 0, other: 0, gross: 0, bonus: 0 }
    bar.net += f.net || 0
    bar.tax += f.tax
    bar.social += f.social
    bar.other += f.other
    bar.gross += f.gross || 0
    if (slipKind(slip) === 'bonus') bar.bonus += f.gross || 0
    byMonth.set(slip.period, bar)
  }
  return [...byMonth.values()].sort((a, b) => a.period.localeCompare(b.period))
}

const ORDER = { payments: 0, tax: 1, social: 2, other: 3 }

// The spreadsheet: a row for every line that has ever appeared, a column for
// every slip, and the total across them. Lines are matched by lineKey, so a
// line printed as 健康保険 one month and 健康保険料 the next stays one row.
export function payBook(slips = []) {
  const sorted = [...slips]
    .filter((s) => s?.period)
    .sort((a, b) => slipColumn(a).localeCompare(slipColumn(b)))
  const columns = sorted.map((s) => ({ id: slipColumn(s), period: s.period, kind: slipKind(s) }))
  const rows = new Map()

  for (const slip of sorted) {
    const id = slipColumn(slip)
    for (const side of ['payments', 'deductions']) {
      for (const line of slipLines(slip, side)) {
        const key = `${side}:${lineKey(line.ja)}`
        const row = rows.get(key) || {
          key,
          side,
          ja: line.ja,
          en: line.en || englishFor(line.ja) || '',
          group: side === 'payments' ? 'payments' : lineGroup(line.ja, line.en),
          cells: {},
          total: 0,
        }
        if (!row.en) row.en = line.en || englishFor(line.ja) || ''
        row.cells[id] = (row.cells[id] || 0) + line.amount
        row.total += line.amount
        rows.set(key, row)
      }
    }
  }

  return {
    columns,
    rows: [...rows.values()].sort(
      (a, b) => ORDER[a.group] - ORDER[b.group] || Math.abs(b.total) - Math.abs(a.total) || a.ja.localeCompare(b.ja)
    ),
  }
}

// One line's history, for its own sheet: the amount on each slip that had
// it, the change from the slip before, and the plain figures about it.
export function lineHistory(row, columns = []) {
  const points = columns
    .filter((c) => Number.isFinite(row?.cells?.[c.id]))
    .map((c) => ({ ...c, amount: row.cells[c.id] }))
  // Changes are between salary months: a bonus line next to a salary line is
  // a different kind of pay, not a rise.
  let before = null
  for (const p of points) {
    if (p.kind === 'bonus') continue
    p.change = before === null ? null : p.amount - before
    before = p.amount
  }
  const salary = points.filter((p) => p.kind !== 'bonus')
  const amounts = salary.map((p) => p.amount)
  return {
    points,
    total: points.reduce((s, p) => s + p.amount, 0),
    average: amounts.length ? Math.round(amounts.reduce((s, v) => s + v, 0) / amounts.length) : null,
    highest: salary.reduce((a, p) => (!a || p.amount > a.amount ? p : a), null),
    lowest: salary.reduce((a, p) => (!a || p.amount < a.amount ? p : a), null),
  }
}

// Why take-home is different from the slip before.
//
// Every line on either side, paired by lineKey. `effect` is what the change
// did to take-home: more pay is plus, a bigger deduction is minus. The effects
// add up to the change in take-home whenever both slips add up themselves.
export function whyChanged(current, previous) {
  if (!current || !previous) return null
  const items = []
  for (const side of ['payments', 'deductions']) {
    const before = new Map()
    for (const l of slipLines(previous, side)) {
      const k = lineKey(l.ja)
      before.set(k, { ...l, amount: (before.get(k)?.amount || 0) + l.amount })
    }
    const now = new Map()
    for (const l of slipLines(current, side)) {
      const k = lineKey(l.ja)
      now.set(k, { ...l, amount: (now.get(k)?.amount || 0) + l.amount })
    }
    for (const k of new Set([...before.keys(), ...now.keys()])) {
      const a = before.get(k)?.amount || 0
      const b = now.get(k)?.amount || 0
      if (a === b) continue
      const line = now.get(k) || before.get(k)
      const change = b - a
      items.push({
        side,
        ja: line.ja,
        en: line.en || englishFor(line.ja) || '',
        group: side === 'payments' ? 'payments' : lineGroup(line.ja, line.en),
        before: a,
        now: b,
        change,
        effect: side === 'payments' ? change : -change,
        isNew: !before.has(k),
        stopped: !now.has(k),
      })
    }
  }
  const was = slipFigures(previous).net
  const is = slipFigures(current).net
  return {
    netChange: Number.isFinite(is) && Number.isFinite(was) ? is - was : null,
    items: items.sort((x, y) => Math.abs(y.effect) - Math.abs(x.effect)),
  }
}

// The salary slip before this one, for whyChanged. A bonus is compared with
// the bonus before it, never with a salary month.
export function previousSlip(slips = [], slip) {
  const kind = slipKind(slip)
  return [...slips]
    .filter((s) => slipKind(s) === kind && s.period < slip.period)
    .sort((a, b) => b.period.localeCompare(a.period))[0] || null
}

// ---- For Excel --------------------------------------------------------------

const GROUP_NAMES = { payments: 'Pay', tax: 'Tax', social: 'Insurance and pension', other: 'Other deduction' }
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// The month-by-month table as rows and columns for downloadCsv (csv.js):
// every item of the year, then earned, tax, insurance, to the government and
// take-home. All in English.
export function bookCsv(slips = [], year) {
  const mine = slips.filter((s) => yearOf(s) === year)
  const book = payBook(mine)
  const figures = new Map(mine.map((s) => [slipColumn(s), slipFigures(s)]))
  const name = (r) => r.en || englishFor(r.ja) || r.ja

  const rows = book.rows.map((r) => ({ item: name(r), group: GROUP_NAMES[r.group], cells: r.cells }))
  for (const [key, item] of [
    ['gross', 'Earned (gross)'],
    ['tax', 'Tax'],
    ['social', 'Insurance and pension'],
    ['government', 'To the government'],
    ['other', 'Other deductions'],
    ['net', 'Take-home'],
  ]) {
    rows.push({
      item,
      group: 'Total',
      cells: Object.fromEntries(book.columns.map((c) => [c.id, figures.get(c.id)?.[key] ?? null])),
    })
  }

  const columns = [
    { label: 'Item', value: (r) => r.item },
    { label: 'Type', value: (r) => r.group },
    ...book.columns.map((c) => ({
      label: `${MONTHS[Number(c.period.slice(5, 7)) - 1]} ${c.period.slice(0, 4)}${c.kind === 'bonus' ? ' bonus' : ''}`,
      value: (r) => (Number.isFinite(r.cells[c.id]) ? r.cells[c.id] : ''),
    })),
    {
      label: `Total ${year}`,
      value: (r) => Object.values(r.cells).reduce((s, v) => s + (Number.isFinite(v) ? v : 0), 0),
    },
  ]
  return { rows, columns }
}
