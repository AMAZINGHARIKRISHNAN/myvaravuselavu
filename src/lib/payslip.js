// Payslips read by the AI fallback: the fixed shape the model returns, the
// check that its numbers hang together, and the mapping onto the printed
// Japanese lines the on-device PDF reader stores.
//
// NO AI IN THIS FILE. A model may read the image; every number below is
// computed here, offline and tested, so an extraction can be checked rather
// than trusted.
import { englishFor } from './payslipTerms'

// The lines a slip is broken into. Kept as flat maps rather than free-form so
// two months are always comparable — a slip that calls something else "other"
// still lands in `other` and still adds up.
export const ALLOWANCE_KEYS = ['base', 'overtime', 'commute', 'housing', 'other']
export const DEDUCTION_KEYS = ['health', 'pension', 'employment', 'incomeTax', 'residentTax', 'other']

// Japanese labels, for the extraction prompt and for showing the original term
// next to the English one — the slip in your hand says 厚生年金, not "pension".
export const LINE_LABELS = {
  base: { en: 'Base pay', ja: '基本給' },
  overtime: { en: 'Overtime', ja: '残業手当' },
  commute: { en: 'Commuting allowance', ja: '通勤手当' },
  housing: { en: 'Housing allowance', ja: '住宅手当' },
  health: { en: 'Health insurance', ja: '健康保険' },
  pension: { en: 'Pension', ja: '厚生年金' },
  employment: { en: 'Employment insurance', ja: '雇用保険' },
  incomeTax: { en: 'Income tax', ja: '所得税' },
  residentTax: { en: 'Resident tax', ja: '住民税' },
  other: { en: 'Other', ja: 'その他' },
}

const num = (v) => {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.round(v)
  // Models hand back "¥16,000" or "16,000円" often enough to be worth handling.
  const cleaned = String(v ?? '').replace(/[^\d.-]/g, '')
  const parsed = parseFloat(cleaned)
  return Number.isFinite(parsed) ? Math.round(parsed) : 0
}

const pickMap = (source, keys) =>
  Object.fromEntries(keys.map((k) => [k, num(source?.[k])]))

// "2026-07" from whatever the model produced.
export function normalizePeriod(value) {
  const text = String(value ?? '').trim()
  const m = text.match(/(\d{4})\D{0,3}(\d{1,2})/)
  if (!m) return ''
  const year = Number(m[1])
  const month = Number(m[2])
  if (month < 1 || month > 12) return ''
  return `${year}-${String(month).padStart(2, '0')}`
}

// Everything downstream assumes this shape, so nothing else has to defend
// against a missing field or a string where a number belongs.
export function normalizePayslip(input) {
  // A default parameter does not catch an explicit null, and the extraction
  // path can hand one over on a failed parse.
  const raw = input || {}
  const allowances = pickMap(raw.allowances, ALLOWANCE_KEYS)
  const deductions = pickMap(raw.deductions, DEDUCTION_KEYS)

  const allowanceTotal = sumMap(allowances)
  const deductionTotal = sumMap(deductions)

  // Gross and net are both printed on a slip, but either can be misread. Fall
  // back to the sum of the lines rather than leaving a zero that would poison
  // every comparison built on top.
  const gross = num(raw.gross) || allowanceTotal
  const net = num(raw.net) || gross - deductionTotal

  return {
    period: normalizePeriod(raw.period),
    gross,
    net,
    allowances,
    deductions,
    workDays: num(raw.workDays),
    overtimeHours: Number.isFinite(Number(raw.overtimeHours)) ? Number(raw.overtimeHours) : 0,
  }
}

const sumMap = (map = {}) => Object.values(map).reduce((s, v) => s + (num(v) || 0), 0)

export const totalAllowances = (p) => sumMap(p?.allowances)
export const totalDeductions = (p) => sumMap(p?.deductions)


// The guard that stops a bad read being saved.
//
// A payslip is internally consistent by construction: gross − deductions = net.
// If the extracted numbers do not satisfy that, ONE of them was misread, and
// saving it would corrupt every trend afterwards. ¥1 of slack absorbs rounding.
export function checkConsistency(p, { tolerance = 1 } = {}) {
  const gross = num(p?.gross)
  const net = num(p?.net)
  const deductions = totalDeductions(p)
  const allowances = totalAllowances(p)

  const problems = []
  if (gross <= 0) problems.push('No gross pay found.')
  if (net <= 0) problems.push('No net pay found.')

  const expectedNet = gross - deductions
  if (gross > 0 && Math.abs(expectedNet - net) > tolerance) {
    problems.push(
      `Gross minus deductions is ${expectedNet.toLocaleString()}, but net reads ${net.toLocaleString()}.`
    )
  }
  if (allowances > 0 && Math.abs(allowances - gross) > tolerance) {
    problems.push(
      `Payment lines add to ${allowances.toLocaleString()}, but gross reads ${gross.toLocaleString()}.`
    )
  }
  if (!p?.period) problems.push('No pay period found.')

  return { ok: problems.length === 0, problems }
}

// ---- Uploads ---------------------------------------------------------------

// Gemini accepts a PDF as inline data, and a payroll-portal PDF is text rather
// than pixels — no glare, no skew, no OCR guessing whether that is a 1 or a 7.
// So a PDF is passed through untouched and only photographs are compressed.
const PDF_MIME = 'application/pdf'

// Inline data is base64, which inflates by about a third, and the request has
// to stay well inside Gemini's limit. Payslip PDFs are tens of kilobytes; a
// 12MB one is a scan, and should be sent as a compressed image instead.
export const MAX_PDF_BYTES = 12 * 1024 * 1024

export function payslipFileKind(file) {
  const type = String(file?.type || '').toLowerCase()
  const name = String(file?.name || '').toLowerCase()
  if (type === PDF_MIME || name.endsWith('.pdf')) {
    return file?.size > MAX_PDF_BYTES ? 'pdf-too-big' : 'pdf'
  }
  if (type.startsWith('image/')) return 'image'
  return 'unsupported'
}

// ---- AI read → printed lines ------------------------------------------------

// The Japanese labels a slip prints for each fixed key, most common first.
// The PDF reader stores lines under the label as printed, so an AI-read month
// must land under the SAME label or every comparison sees one line stop and
// another start — a fake rate change on both.
const PRINTED_LABELS = {
  payments: {
    base: ['基本給', '基本給(月給者)', '基本給与'],
    overtime: ['時間外手当', '普通残業手当', '残業手当'],
    commute: ['通勤手当', '通勤費'],
    housing: ['住宅手当'],
    other: ['その他支給'],
  },
  deductions: {
    health: ['健康保険料', '健康保険'],
    pension: ['厚生年金保険料', '厚生年金'],
    employment: ['雇用保険料', '雇用保険'],
    incomeTax: ['所得税'],
    residentTax: ['住民税'],
    other: ['その他控除'],
  },
}

// The model's fixed-key slip as printed lines, in the shape the PDF reader
// produces. `known` is every label already on saved slips: when this employer
// prints 健康保険 rather than 健康保険料, the AI month follows suit.
export function aiPayslipLines(p, known = []) {
  const seen = new Set(known)
  const lines = (map, side) =>
    Object.entries(map || {})
      .filter(([, v]) => Number.isFinite(v) && v !== 0)
      .map(([key, amount]) => {
        const options = PRINTED_LABELS[side][key] || [key]
        const ja = options.find((o) => seen.has(o)) || options[0]
        return { ja, en: englishFor(ja) || LINE_LABELS[key]?.en || '', amount }
      })
  return {
    period: p?.period || '',
    payments: lines(p?.allowances, 'payments'),
    deductions: lines(p?.deductions, 'deductions'),
    attendance: [],
    totals: {
      gross: p?.gross,
      net: p?.net,
      deductions: Object.values(p?.deductions || {}).reduce((s, v) => s + (v || 0), 0),
    },
  }
}
