import { describe, it, expect } from 'vitest'
import {
  payslipFileKind,
  MAX_PDF_BYTES,
  normalizePeriod,
  normalizePayslip,
  totalAllowances,
  totalDeductions,
  checkConsistency,
  aiPayslipLines,
  DEDUCTION_KEYS,
} from './payslip'

// A consistent slip: allowances add to gross, gross − deductions = net.
const slip = (period, over = {}) => {
  const allowances = { base: 280000, overtime: 0, commute: 11200, housing: 0, other: 0, ...over.allowances }
  const deductions = {
    health: 16000, pension: 29000, employment: 1900,
    incomeTax: 6500, residentTax: 12000, other: 0,
    ...over.deductions,
  }
  const gross = Object.values(allowances).reduce((s, v) => s + v, 0)
  const net = gross - Object.values(deductions).reduce((s, v) => s + v, 0)
  return { period, gross, net, allowances, deductions, workDays: 21, overtimeHours: 0 }
}

describe('normalizePeriod', () => {
  it('reads the shapes a slip or a model produces', () => {
    expect(normalizePeriod('2026-07')).toBe('2026-07')
    expect(normalizePeriod('2026/7')).toBe('2026-07')
    expect(normalizePeriod('2026年7月')).toBe('2026-07')
    expect(normalizePeriod('July 2026')).toBe('')
  })

  it('rejects an impossible month rather than guessing', () => {
    expect(normalizePeriod('2026-13')).toBe('')
    expect(normalizePeriod('')).toBe('')
    expect(normalizePeriod(null)).toBe('')
  })
})

describe('normalizePayslip', () => {
  it('coerces the strings a model hands back', () => {
    const p = normalizePayslip({
      period: '2026年7月',
      gross: '¥291,200',
      net: '225,800円',
      allowances: { base: '280000', commute: '11,200' },
      deductions: { health: 16000 },
    })
    expect(p.period).toBe('2026-07')
    expect(p.gross).toBe(291200)
    expect(p.net).toBe(225800)
    expect(p.allowances.commute).toBe(11200)
  })

  it('fills every line so two months are always comparable', () => {
    const p = normalizePayslip({})
    for (const k of DEDUCTION_KEYS) expect(p.deductions[k]).toBe(0)
  })

  // A zero gross would poison every trend built on top of it.
  it('falls back to the sum of the lines when a total is missing', () => {
    const p = normalizePayslip({
      allowances: { base: 200000, commute: 10000 },
      deductions: { health: 15000 },
    })
    expect(p.gross).toBe(210000)
    expect(p.net).toBe(195000)
  })

  it('survives complete rubbish without throwing', () => {
    expect(() => normalizePayslip(null)).not.toThrow()
    expect(normalizePayslip({ gross: 'abc' }).gross).toBe(0)
  })
})

describe('totals', () => {
  it('adds the two sides up', () => {
    const p = slip('2026-07')
    expect(totalAllowances(p)).toBe(291200)
    expect(totalDeductions(p)).toBe(65400)
  })
})

// The guard that stops a misread number being saved.
describe('checkConsistency', () => {
  it('passes a slip that adds up', () => {
    expect(checkConsistency(slip('2026-07')).ok).toBe(true)
  })

  it('catches a misread net', () => {
    const bad = { ...slip('2026-07'), net: 999999 }
    const result = checkConsistency(bad)
    expect(result.ok).toBe(false)
    expect(result.problems.join(' ')).toMatch(/net reads/)
  })

  it('catches payment lines that do not add to gross', () => {
    const bad = slip('2026-07')
    bad.allowances.base = 100000 // lines no longer sum to the printed gross
    expect(checkConsistency(bad).ok).toBe(false)
  })

  it('insists on a period — an undated slip cannot be compared', () => {
    expect(checkConsistency({ ...slip('2026-07'), period: '' }).ok).toBe(false)
  })

  it('allows a yen of rounding', () => {
    const p = slip('2026-07')
    expect(checkConsistency({ ...p, net: p.net - 1 }).ok).toBe(true)
  })
})

// An AI-read month must be stored under the labels the PDF reader uses, or a
// month read each way looks like one line stopping and another starting.
describe('aiPayslipLines', () => {
  it('stores lines under the printed Japanese label, not the model key', () => {
    const lines = aiPayslipLines(slip('2026-07'))
    expect(lines.deductions.map((l) => l.ja)).toEqual(['健康保険料', '厚生年金保険料', '雇用保険料', '所得税', '住民税'])
    expect(lines.deductions.find((l) => l.ja === '所得税')).toEqual({ ja: '所得税', en: 'Income tax', amount: 6500 })
    expect(lines.payments.map((l) => l.ja)).toEqual(['基本給', '通勤手当'])
    expect(JSON.stringify(lines)).not.toMatch(/incomeTax|residentTax/)
  })

  it('follows the label this employer already prints', () => {
    const lines = aiPayslipLines(slip('2026-07'), ['健康保険', '厚生年金'])
    expect(lines.deductions.map((l) => l.ja)).toContain('健康保険')
    expect(lines.deductions.map((l) => l.ja)).toContain('厚生年金')
    expect(lines.deductions.map((l) => l.ja)).toContain('雇用保険料')
  })

  it('files "other" on each side under its own label', () => {
    const lines = aiPayslipLines(slip('2026-07', { allowances: { other: 5000 }, deductions: { other: 700 } }))
    expect(lines.payments.find((l) => l.ja === 'その他支給').en).toBe('Other payment')
    expect(lines.deductions.find((l) => l.ja === 'その他控除').en).toBe('Other deduction')
  })

  it('keeps the totals in the shape the screen reads', () => {
    const p = slip('2026-07')
    expect(aiPayslipLines(p).totals).toEqual({ gross: p.gross, net: p.net, deductions: 65400 })
    expect(aiPayslipLines(p).period).toBe('2026-07')
  })
})

describe('payslipFileKind', () => {
  const file = (type, name, size = 1000) => ({ type, name, size })

  it('passes a PDF straight through — it is text, not pixels', () => {
    expect(payslipFileKind(file('application/pdf', 'july.pdf'))).toBe('pdf')
  })

  // Some browsers hand over an empty type for a file picked from Files.
  it('falls back to the extension when the browser gives no type', () => {
    expect(payslipFileKind(file('', 'july.pdf'))).toBe('pdf')
  })

  it('sends a photograph down the compression path', () => {
    expect(payslipFileKind(file('image/jpeg', 'IMG_1234.JPG'))).toBe('image')
  })

  // A huge PDF is a scan; base64 inflates it by a third and the request fails.
  it('refuses a PDF too big to inline', () => {
    expect(payslipFileKind(file('application/pdf', 'scan.pdf', MAX_PDF_BYTES + 1))).toBe('pdf-too-big')
  })

  it('rejects anything else rather than sending it and failing', () => {
    expect(payslipFileKind(file('text/csv', 'pay.csv'))).toBe('unsupported')
    expect(payslipFileKind(null)).toBe('unsupported')
  })
})
