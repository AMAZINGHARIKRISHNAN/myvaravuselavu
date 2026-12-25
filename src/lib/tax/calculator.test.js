import { describe, it, expect } from 'vitest'
import { calculatorFields, calculatorInput, calculatorResult } from './calculator'
import { estimate } from './engine'
import { rulesFor } from './rules'

// The saving figures are given here so the test does not depend on them.
const rules = {
  ...rulesFor(2026),
  saving: {
    lifeInsuranceCaps: { value: { incomeTax: 120_000, residentTax: 70_000 } },
    medicalThreshold: { value: { amount: 100_000, incomeRate: 0.05, cap: 2_000_000 } },
    hometownSelfPay: { value: 2_000 },
  },
}
const form = { gross: '4,000,000', social: 600000, kinds: ['general'], ideco: 276000, life: 150000, medical: 180000, hometown: 30000 }

describe('calculator input', () => {
  it('holds each deduction to its own limit', () => {
    const { input, parts } = calculatorInput(form, rules)
    expect(input.gross).toBe(4_000_000)
    expect(parts).toMatchObject({ ideco: 276_000, lifeIncome: 120_000, lifeResident: 70_000, medical: 80_000, donation: 30_000, credit: 28_000 })
    expect(input.otherDeductions).toBe(276_000 + 120_000 + 80_000)
    expect(input.residentOtherDeductions).toBe(276_000 + 70_000 + 80_000)
    expect(input.residentCredit).toBe(28_000)
  })

  it('uses 5% of income as the medical threshold when that is lower', () => {
    const { parts } = calculatorInput({ gross: 1_500_000, medical: 60_000 }, rules)
    expect(parts.medicalFloor).toBe(38_000) // 5% of 760,000 salary income
    expect(parts.medical).toBe(22_000)
  })

  it('switches a field off when the year has no rule for it', () => {
    const bare = { ...rules, saving: undefined }
    expect(calculatorFields(bare)).toEqual({ life: false, hometown: false, medical: false })
    const { input } = calculatorInput(form, bare)
    expect(input.otherDeductions).toBe(276_000)
    expect(input.residentCredit).toBe(0)
  })

  it('takes a donation off resident tax, never below zero', () => {
    const plain = calculatorInput({ gross: 4_000_000, social: 600_000, kinds: [] }, rules)
    const given = calculatorInput({ gross: 4_000_000, social: 600_000, kinds: [], hometown: 30_000 }, rules)
    const a = estimate(plain.input, 2026)
    const b = estimate(given.input, 2026)
    expect(a.residentTax.tax - b.residentTax.tax).toBe(28_000)
    expect(a.incomeTax.tax).toBe(b.incomeTax.tax)
    const huge = calculatorInput({ gross: 4_000_000, social: 600_000, kinds: [], hometown: 9_000_000 }, rules)
    const c = estimate(huge.input, 2026)
    expect(c.residentTax.incomePart).toBe(0)
    expect(calculatorResult(c, huge).creditLost).toBeGreaterThan(0)
  })

  it('gives total, rate and take-home', () => {
    const made = calculatorInput({ gross: 4_000_000, social: 600_000, kinds: [] }, rules)
    const r = calculatorResult(estimate(made.input, 2026), made)
    expect(r.total).toBe(r.incomeTax + r.residentTax)
    expect(r.takeHome).toBe(4_000_000 - 600_000 - r.total)
    expect(r.rate).toBeCloseTo(r.total / 4_000_000)
  })
})
