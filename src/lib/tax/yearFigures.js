// One tax year in figures, from the payslips already saved as income records.
// Nothing here is a tax rule: it only adds up what the slips say.
import { netOf } from '../payslipAnalysis'
import { slipFigures, slipKind, slipLines } from '../payslipBook'

const sum = (list) => list.reduce((s, l) => s + (Number(l.amount) || 0), 0)
const name = (l) => String(l?.ja || '').normalize('NFKC')
const INCOME_TAX = /所得税|年末調整|年調/
const RESIDENT_TAX = /住民税|市民税|県民税|都民税/
const HOUSING = /社宅|家賃|寮費|住宅/
const NON_TAXABLE = /非課税/
const EN_NON_TAXABLE = /non-?taxable|not taxed/i
const EN = { incomeTax: /income tax|year-end tax/i, residentTax: /resident tax|local tax/i, housing: /housing|rent|dormitory/i }

// The slips held on income records, oldest first.
export const slipsFrom = (income = []) =>
  income
    .filter((r) => r.payslip?.period)
    .map((r) => ({ ...r.payslip, kind: slipKind(r.payslip), id: r.id }))
    .sort((a, b) => a.period.localeCompare(b.period) || a.kind.localeCompare(b.kind))

// What one slip comes to, split the way the Tax tab shows it.
//
//   taxable   the pay that tax is worked out on. The slip's own figure when it
//             prints one; otherwise pay minus the lines marked non-taxable
//             (commuting money).
//   other     whatever is left of the slip's total deductions, so the parts
//             always add up to that total even if a line was misread.
//   adds      pay minus total deductions is the net pay
//   misread   the lines do not add up to the slip's own total: a note on the
//             slip was probably read as a line
export function slipTaxFigures(slip) {
  const f = slipFigures(slip)
  const deductions = slipLines(slip, 'deductions')
  const pick = (ja, en) => sum(deductions.filter((l) => ja.test(name(l)) || en.test(l.en || '')))
  const incomeTax = pick(INCOME_TAX, EN.incomeTax)
  const residentTax = pick(RESIDENT_TAX, EN.residentTax)
  const housing = sum(deductions.filter((l) => !INCOME_TAX.test(name(l)) && !RESIDENT_TAX.test(name(l)) && (HOUSING.test(name(l)) || EN.housing.test(l.en || ''))))
  const printed = (key) => (Number.isFinite(slip?.totals?.[key]) ? slip.totals[key] : null)
  const nonTaxable = sum(slipLines(slip, 'payments').filter((l) => NON_TAXABLE.test(name(l)) || EN_NON_TAXABLE.test(l.en || '')))
  const taxable = printed('taxable') > 0 ? printed('taxable') : f.gross - nonTaxable
  const total = printed('deductions') ?? f.deductions
  const net = netOf(slip) ?? f.gross - total
  const other = total - f.social - incomeTax - residentTax - housing
  return { period: slip.period, kind: slipKind(slip), gross: f.gross, taxable, social: f.social, incomeTax, residentTax, housing, other, deductions: total, net, adds: f.gross - total === net, misread: total !== f.deductions }
}

const yearOf = (slip) => Number(String(slip?.period || '').slice(0, 4)) || null

export function yearFigures(slips = [], year) {
  const rows = slips.filter((s) => yearOf(s) === year).map(slipTaxFigures)
  const total = { year, slips: rows.length, months: 0, bonuses: 0, gross: 0, taxable: 0, social: 0, incomeTax: 0, residentTax: 0, housing: 0, other: 0, net: 0 }
  const months = new Set()
  for (const r of rows) {
    for (const k of ['gross', 'taxable', 'social', 'incomeTax', 'residentTax', 'housing', 'other', 'net']) total[k] += r[k] || 0
    if (r.kind === 'bonus') total.bonuses += 1
    else months.add(r.period)
  }
  total.months = months.size
  total.missingMonths = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`).filter((m) => !months.has(m))
  total.mismatched = rows.filter((r) => !r.adds).map((r) => r.period)
  total.misread = rows.filter((r) => r.misread).map((r) => r.period)
  return { ...total, rows }
}

// The tax certificate against the year's slips. Each line: what it is, both
// figures, and whether they agree.
export function certificateCheck(figures, certificate) {
  if (!certificate) return []
  const lines = [
    ['gross', 'Pay (支払金額)', figures.taxable],
    ['socialInsurance', 'Social insurance (社会保険料等の金額)', figures.social],
    ['incomeTax', 'Income tax withheld (源泉徴収税額)', figures.incomeTax],
  ]
  return lines
    .filter(([key]) => Number.isFinite(certificate[key]) && certificate[key] !== null)
    .map(([key, label, slips]) => ({ key, label, slips, certificate: certificate[key], difference: certificate[key] - slips, ok: certificate[key] === slips }))
}
