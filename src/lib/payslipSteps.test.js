import { describe, it, expect } from 'vitest'
import { detectDeductionSteps } from './payslipAnalysis'

// A slip in the shape the parser produces now: deduction lines as printed.
const slip = (period, deductions) => ({
  period,
  deductions: Object.entries(deductions).map(([ja, amount]) => ({ ja, en: '', amount })),
})

// The line this exists for. 住民税 is not deducted at all in your first year,
// then starts in June at a rate set by the previous year's income — the single
// most surprising line on a Japanese payslip.
const residentTaxYear = [
  slip('2026-03', { 健康保険: 14000, 住民税: 0 }),
  slip('2026-04', { 健康保険: 14000, 住民税: 0 }),
  slip('2026-05', { 健康保険: 14000, 住民税: 0 }),
  slip('2026-06', { 健康保険: 14000, 住民税: 18500 }),
  slip('2026-07', { 健康保険: 14000, 住民税: 18500 }),
  slip('2026-08', { 健康保険: 14000, 住民税: 18500 }),
]

describe('catching the June resident-tax rise', () => {
  it('finds it, and says what it costs across a year', () => {
    const steps = detectDeductionSteps(residentTaxYear)
    expect(steps).toHaveLength(1)
    expect(steps[0]).toMatchObject({
      ja: '住民税',
      period: '2026-06',
      from: 0,
      to: 18500,
      change: 18500,
      annualImpact: 18500 * 12,
      provisional: false,
    })
  })

  it('finds it even when the line was absent rather than zero', () => {
    const absent = [
      slip('2026-04', { 健康保険: 14000 }),
      slip('2026-05', { 健康保険: 14000 }),
      slip('2026-06', { 健康保険: 14000, 住民税: 18500 }),
      slip('2026-07', { 健康保険: 14000, 住民税: 18500 }),
    ]
    expect(detectDeductionSteps(absent)[0]).toMatchObject({ ja: '住民税', to: 18500 })
  })

  it('says nothing about the line that did not move', () => {
    expect(detectDeductionSteps(residentTaxYear).some((s) => s.ja === '健康保険')).toBe(false)
  })
})

describe('the September insurance re-grade', () => {
  it('catches a rise that holds', () => {
    const steps = detectDeductionSteps([
      slip('2026-07', { 厚生年金: 27000 }),
      slip('2026-08', { 厚生年金: 27000 }),
      slip('2026-09', { 厚生年金: 33000 }),
      slip('2026-10', { 厚生年金: 33000 }),
    ])
    expect(steps).toHaveLength(1)
    expect(steps[0]).toMatchObject({ ja: '厚生年金', period: '2026-09', change: 6000 })
  })

  it('reports a drop as readily as a rise', () => {
    const steps = detectDeductionSteps([
      slip('2026-08', { 厚生年金: 33000 }),
      slip('2026-09', { 厚生年金: 25000 }),
      slip('2026-10', { 厚生年金: 25000 }),
    ])
    expect(steps[0].change).toBe(-8000)
    expect(steps[0].annualImpact).toBe(-96000)
  })
})

describe('what must NOT be reported', () => {
  // A one-off is not a new rate. Without the guard it is reported twice: once
  // going up, once coming back down.
  it('ignores a spike that returns to where it was', () => {
    expect(
      detectDeductionSteps([
        slip('2026-04', { その他控除: 0 }),
        slip('2026-05', { その他控除: 30000 }),
        slip('2026-06', { その他控除: 0 }),
        slip('2026-07', { その他控除: 0 }),
      ])
    ).toEqual([])
  })

  it('ignores a change too small to be a re-grade', () => {
    expect(
      detectDeductionSteps([
        slip('2026-07', { 所得税: 8000 }),
        slip('2026-08', { 所得税: 8300 }),
        slip('2026-09', { 所得税: 8300 }),
      ])
    ).toEqual([])
  })

  it('ignores a proportionally small change even when the yen figure is large', () => {
    expect(
      detectDeductionSteps([
        slip('2026-07', { 健康保険: 100000 }),
        slip('2026-08', { 健康保険: 105000 }),
        slip('2026-09', { 健康保険: 105000 }),
      ])
    ).toEqual([])
  })

  it('ignores a jump the following months do not keep', () => {
    expect(
      detectDeductionSteps([
        slip('2026-06', { 住民税: 10000 }),
        slip('2026-07', { 住民税: 40000 }),
        slip('2026-08', { 住民税: 10000 }),
        slip('2026-09', { 住民税: 10000 }),
      ])
    ).toEqual([])
  })

  // The correction is not the previous rate. Comparing against it turns a
  // ¥2,000 rise into a ¥28,000 fall — the exact number the old version
  // reported, annualised to −¥336,000.
  it('measures past a one-off correction, not from it', () => {
    const steps = detectDeductionSteps([
      slip('2026-06', { 住民税: 10000 }),
      slip('2026-07', { 住民税: 40000 }),
      slip('2026-08', { 住民税: 12000 }),
      slip('2026-09', { 住民税: 12000 }),
    ])
    expect(steps).toHaveLength(1)
    expect(steps[0]).toMatchObject({ from: 10000, to: 12000, change: 2000 })
  })
})

describe('edges', () => {
  // With no later month there is nothing to confirm it against. Reporting it as
  // provisional beats dropping it silently — a rise you have only seen once is
  // still the thing you want to know about.
  it('marks a step with no month after it as provisional', () => {
    const steps = detectDeductionSteps([
      slip('2026-05', { 住民税: 0 }),
      slip('2026-06', { 住民税: 18500 }),
    ])
    expect(steps[0].provisional).toBe(true)
  })

  it('needs at least two slips', () => {
    expect(detectDeductionSteps([slip('2026-06', { 住民税: 18500 })])).toEqual([])
    expect(detectDeductionSteps([])).toEqual([])
    expect(detectDeductionSteps()).toEqual([])
  })

  it('ignores a slip with no period rather than guessing its order', () => {
    const steps = detectDeductionSteps([
      { deductions: [{ ja: '住民税', amount: 99999 }] },
      slip('2026-05', { 住民税: 0 }),
      slip('2026-06', { 住民税: 18500 }),
    ])
    expect(steps.every((s) => s.period)).toBe(true)
  })

  it('sorts by period, not by the order they were uploaded', () => {
    const steps = detectDeductionSteps([
      slip('2026-07', { 住民税: 18500 }),
      slip('2026-05', { 住民税: 0 }),
      slip('2026-06', { 住民税: 18500 }),
    ])
    expect(steps[0].period).toBe('2026-06')
  })

  it('puts the biggest change first', () => {
    const steps = detectDeductionSteps([
      slip('2026-05', { 住民税: 0, 厚生年金: 27000 }),
      slip('2026-06', { 住民税: 18500, 厚生年金: 33000 }),
      slip('2026-07', { 住民税: 18500, 厚生年金: 33000 }),
    ])
    expect(steps.map((s) => s.ja)).toEqual(['住民税', '厚生年金'])
  })

  // The old fixed-key shape must keep working: slips stored before the parser
  // changed are still in the database.
  it('reads slips saved in the old flat-map shape', () => {
    const steps = detectDeductionSteps([
      { period: '2026-05', deductions: { residentTax: 0, health: 14000 } },
      { period: '2026-06', deductions: { residentTax: 18500, health: 14000 } },
      { period: '2026-07', deductions: { residentTax: 18500, health: 14000 } },
    ])
    expect(steps).toHaveLength(1)
    expect(steps[0]).toMatchObject({ ja: 'residentTax', to: 18500 })
  })
})
