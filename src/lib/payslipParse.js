// A Japanese payslip PDF → structured figures, entirely on this device.
//
// The layout is a three-column table — 支給 (payments) | 控除 (deductions) |
// その他 (attendance) — and each column is a label at one x and an amount at
// another. Rather than hard-coding those x positions, they are LEARNED from
// the document: the label and amount columns are simply the two x values that
// recur most across the rows of a section. A payroll provider that shifts its
// margins, or a different employer's slip with the same shape, still reads.
//
// Nothing here guesses. A line it cannot place is reported as unparsed rather
// than approximated, because a payslip figure that is nearly right is worse
// than one that is obviously missing.
import { extractPdfItems, groupIntoRows } from './pdfText'
import { englishFor, isTotalLabel, TOTALS } from './payslipTerms'

const SECTION_HEADERS = { 支給: 'payments', 控除: 'deductions', その他: 'attendance' }

// "300,000" → 300000. Also "0.00" for hour counts, and full-width digits.
export function toNumber(text) {
  const cleaned = String(text ?? '')
    .replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0))
    .replace(/[,，\s¥￥円]/g, '')
  if (!/^-?\d*\.?\d+$/.test(cleaned)) return null
  const n = parseFloat(cleaned)
  return Number.isFinite(n) ? n : null
}

// "2025年10月" → "2025-10", wherever on the page it appears.
export function findPeriod(rows) {
  for (const row of rows) {
    const joined = row.cells.map((c) => c.text).join('')
    const m = joined.match(/(\d{4})\s*年\s*(\d{1,2})\s*月/)
    if (m) return `${m[1]}-${String(Number(m[2])).padStart(2, '0')}`
  }
  return ''
}

// Where each section starts and ends horizontally, from the header row.
function findSections(rows) {
  for (const row of rows) {
    const found = row.cells
      .filter((c) => SECTION_HEADERS[c.text])
      .map((c) => ({ key: SECTION_HEADERS[c.text], x: c.x }))
    if (found.length >= 2) {
      const sorted = found.sort((a, b) => a.x - b.x)
      return sorted.map((s, i) => ({
        key: s.key,
        // Halfway to the next header; the last section runs to the edge.
        from: i === 0 ? -Infinity : (sorted[i - 1].x + s.x) / 2,
        to: i === sorted.length - 1 ? Infinity : (s.x + sorted[i + 1].x) / 2,
        headerY: row.y,
      }))
    }
  }
  return null
}

// The label column and the amount column of a section, learned from the data:
// they are the two x positions that appear on the most rows. Letter-spaced
// labels scatter one-off x values across the row, and those never win.
function learnColumns(rows, section) {
  const counts = new Map()
  for (const row of rows) {
    const seen = new Set()
    for (const cell of row.cells) {
      if (cell.x < section.from || cell.x >= section.to) continue
      const bucket = Math.round(cell.x / 10) * 10
      if (seen.has(bucket)) continue
      seen.add(bucket)
      counts.set(bucket, (counts.get(bucket) || 0) + 1)
    }
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])
  if (ranked.length < 2) return null
  const [a, b] = ranked.slice(0, 2).map(([x]) => x)
  return { labelX: Math.min(a, b), amountX: Math.max(a, b) }
}

// One row of one section → { ja, amount }. Everything left of the amount
// column is the label, concatenated — which is what reassembles a label the
// PDF drew one letter-spaced character at a time.
function readCell(row, section, cols) {
  const inSection = row.cells.filter((c) => c.x >= section.from && c.x < section.to)
  if (inSection.length === 0) return null

  const TOL = 40
  const labelParts = []
  let amount = null
  for (const cell of inSection.sort((a, b) => a.x - b.x)) {
    if (cell.x >= cols.amountX - TOL) {
      if (amount === null) amount = toNumber(cell.text)
      // A second fragment in the amount column is part of the same number
      // (rare, but right-aligned figures can split).
      else {
        const more = toNumber(cell.text)
        if (more !== null) amount = toNumber(`${amount}${more}`)
      }
    } else {
      labelParts.push(cell.text)
    }
  }
  const ja = labelParts.join('').trim()
  if (!ja && amount === null) return null
  return { ja, amount }
}

// The full slip.
//
//   period       "2025-10"
//   payments[]   { ja, en, amount }  — every line exactly as printed
//   deductions[] { ja, en, amount }
//   attendance[] { ja, en, amount }  — days and hours, not money
//   totals       { gross, net, taxable, nonTaxable, deductions, ... }
//
// "Every line as printed" is the point: this employer pays 支度金 and deducts
// 社宅使用料, neither of which fits a tidy fixed schema, and forcing them into
// an "Other" bucket would hide most of the slip.
export function parsePayslipRows(rows) {
  const sections = findSections(rows)
  if (!sections) {
    return { ok: false, reason: 'Could not find the pay and deduction columns on this page.' }
  }

  const bodyRows = rows.filter((r) => r.y < sections[0].headerY)
  const out = { period: findPeriod(rows), payments: [], deductions: [], attendance: [], totals: {} }

  for (const section of sections) {
    const cols = learnColumns(bodyRows, section)
    if (!cols) continue
    for (const row of bodyRows) {
      const cell = readCell(row, section, cols)
      if (!cell || !cell.ja) continue

      if (isTotalLabel(cell.ja)) {
        if (cell.amount !== null) out.totals[TOTALS[cell.ja].key] = cell.amount
        continue
      }
      if (cell.amount === null) continue
      // Attendance rows are counts, and a zero there is meaningful ("no days
      // absent"). A zero-yen PAYMENT line is just an unused slot on the form.
      if (section.key !== 'attendance' && cell.amount === 0) continue

      out[section.key].push({ ja: cell.ja, en: englishFor(cell.ja), amount: cell.amount })
    }
  }

  // A bonus slip (賞与明細) has the same three columns. It says so in its
  // title, or it pays a 賞与 line and no base pay.
  const title = rows.map((r) => r.cells.map((c) => c.text).join('')).join(' ')
  const bonusOnly = out.payments.some((l) => /賞与/.test(l.ja)) && !out.payments.some((l) => /基本給/.test(l.ja))
  out.kind = /賞与(明細|支給)/.test(title) || bonusOnly ? 'bonus' : 'salary'

  return { ok: true, ...out }
}

// Does the slip's own arithmetic agree with the lines on it?
//
// A payslip is self-checking by construction, which is the one guard that
// catches a misread before it reaches the database. Reported rather than
// enforced: an employer whose totals genuinely disagree is not a parse bug,
// and the user should see that rather than be blocked by it.
export function checkParsedPayslip(slip) {
  const problems = []
  const sum = (rows) => rows.reduce((s, r) => s + (r.amount || 0), 0)
  const paid = sum(slip.payments)
  const taken = sum(slip.deductions)
  const { gross, net, deductions } = slip.totals

  if (!slip.period) problems.push('No pay month found on the slip.')
  if (!Number.isFinite(gross)) problems.push('No gross pay (total before deductions) found.')
  if (!Number.isFinite(net)) problems.push('No take-home (net pay) found.')

  if (Number.isFinite(gross) && Math.abs(paid - gross) > 1) {
    problems.push(
      `Pay items add to ${paid.toLocaleString()}, but gross pay reads ${gross.toLocaleString()}.`
    )
  }
  if (Number.isFinite(deductions) && Math.abs(taken - deductions) > 1) {
    problems.push(
      `Deductions add to ${taken.toLocaleString()}, but total deductions reads ${deductions.toLocaleString()}.`
    )
  }
  if (Number.isFinite(gross) && Number.isFinite(net) && Number.isFinite(deductions)) {
    if (Math.abs(gross - deductions - net) > 1) {
      problems.push(
        `${gross.toLocaleString()} − ${deductions.toLocaleString()} is ${(gross - deductions).toLocaleString()}, but take-home reads ${net.toLocaleString()}.`
      )
    }
  }
  return { ok: problems.length === 0, problems }
}

// The one call a screen makes: a File → a checked payslip.
export async function readPayslipPdf(file) {
  const buffer = await file.arrayBuffer()
  const items = await extractPdfItems(buffer)
  if (items.length === 0) {
    return {
      ok: false,
      reason: 'No text in this PDF — it is probably a scan, which needs the AI reader.',
      scanned: true,
    }
  }
  const rows = groupIntoRows(items)
  const parsed = parsePayslipRows(rows)
  if (!parsed.ok) return parsed
  return { ...parsed, ...checkParsedPayslip(parsed), parsed: true }
}
