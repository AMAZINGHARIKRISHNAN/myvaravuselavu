import { describe, it, expect } from 'vitest'
import { certificateCheck, slipTaxFigures, slipsFrom, yearFigures } from './yearFigures'

// Invented figures.
const slip = (period, { base = 250000, income = 5000, resident = 0, housing = 30000, net, kind, adjust = 0 } = {}) => {
  const payments = [{ ja: '基本給', en: 'Base pay', amount: base }]
  const deductions = [
    { ja: '健康保険料', en: 'Health insurance', amount: 12000 },
    { ja: '厚生年金保険料', en: 'Pension (employees)', amount: 22000 },
    { ja: '所得税', en: 'Income tax', amount: income },
    ...(resident ? [{ ja: '住民税', en: 'Resident tax', amount: resident }] : []),
    ...(adjust ? [{ ja: '年末調整過不足税額', en: 'Year-end tax adjustment balance', amount: adjust }] : []),
    { ja: '社宅使用料', en: 'Company housing rent', amount: housing },
    { ja: '食券', en: 'Meal tickets', amount: 1000 },
  ]
  const taken = deductions.reduce((s, l) => s + l.amount, 0)
  return { period, ...(kind ? { kind } : {}), payments, deductions, totals: { gross: base, taxable: base, deductions: taken, net: net ?? base - taken } }
}

describe('year figures from payslips', () => {
  it('splits one slip into tax, insurance, rent and the rest', () => {
    const f = slipTaxFigures(slip('2026-05', { resident: 8000 }))
    expect(f).toMatchObject({ gross: 250000, social: 34000, incomeTax: 5000, residentTax: 8000, housing: 30000, other: 1000, net: 172000, adds: true })
  })

  it('counts the year-end adjustment as income tax, refund included', () => {
    expect(slipTaxFigures(slip('2026-12', { adjust: -4000 })).incomeTax).toBe(1000)
  })

  it('flags a slip whose pay minus deductions is not its net pay', () => {
    expect(slipTaxFigures(slip('2026-05', { net: 1 })).adds).toBe(false)
  })

  it('leaves non-taxable pay out when the slip prints no taxable figure', () => {
    const s = slip('2026-03')
    s.payments.push({ ja: '通勤手当計(非課税)', en: 'Commuting allowance (non-taxable)', amount: 60000 })
    s.totals = { gross: 310000, deductions: s.totals.deductions, net: 310000 - s.totals.deductions }
    expect(slipTaxFigures(s)).toMatchObject({ gross: 310000, taxable: 250000, adds: true })
  })

  it('trusts the slip total when a note was read as a deduction line', () => {
    const s = slip('2026-11')
    s.deductions.push({ ja: '退職金の説明', amount: 97000 })
    const f = slipTaxFigures(s)
    expect(f).toMatchObject({ adds: true, misread: true, other: 1000, net: 180000 })
    expect(f.social + f.incomeTax + f.residentTax + f.housing + f.other + f.net).toBe(f.gross)
    expect(yearFigures([s], 2026).misread).toEqual(['2026-11'])
  })

  it('adds up a year, names missing months and keeps other years out', () => {
    const slips = [slip('2025-12'), slip('2026-01'), slip('2026-02', { net: 5 }), slip('2026-06', { kind: 'bonus', base: 100000, housing: 0 })]
    const y = yearFigures(slips, 2026)
    expect(y).toMatchObject({ slips: 3, months: 2, bonuses: 1, gross: 600000, incomeTax: 15000, mismatched: ['2026-02'] })
    expect(y.missingMonths).toHaveLength(10)
    expect(y.missingMonths[0]).toBe('2026-03')
  })

  it('reads slips off income records', () => {
    const slips = slipsFrom([{ id: 'a', payslip: slip('2026-02') }, { id: 'b', amount: 5 }, { id: 'c', payslip: slip('2026-01') }])
    expect(slips.map((s) => s.id)).toEqual(['c', 'a'])
  })

  it('compares the tax certificate with the slips', () => {
    const y = yearFigures([slip('2026-01'), slip('2026-02')], 2026)
    const lines = certificateCheck(y, { gross: 500000, socialInsurance: 68000, incomeTax: 9000, salaryIncome: null })
    expect(lines.map((l) => [l.key, l.ok, l.difference])).toEqual([
      ['gross', true, 0],
      ['socialInsurance', true, 0],
      ['incomeTax', false, -1000],
    ])
    expect(certificateCheck(y, null)).toEqual([])
  })
})
