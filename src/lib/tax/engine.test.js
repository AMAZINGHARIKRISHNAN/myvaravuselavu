import { describe, expect, it } from 'vitest'
import { compareScenarios, estimate, incomeTax, residentTax, salaryIncome } from './engine'
import { allRules, noRulesWarning, rulesFor } from './rules'

// Made-up pay, worked out by hand from the 2026 rules. Real figures live only
// in the git-ignored engine.private.test.js on the owner's machine.
const rules = rulesFor(2026)
const PAY = { gross: 4_500_000, socialInsurance: 650_000 }
const SISTER = ['specific']
const SISTER_PARENT = ['specific', 'general']
const ALL_THREE = ['specific', 'general', 'general']

describe('salary income (2026 table)', () => {
  it.each([
    [0, 0],
    [700_000, 0],
    [741_000, 1_000],
    [1_500_000, 760_000],
    [2_191_000, 1_451_000],
    [2_192_999, 1_451_000],
    [2_195_000, 1_453_000],
    [2_199_999, 1_456_000],
    [2_200_000, 1_460_000],
    [2_203_999, 1_460_000],
    [3_600_000, 2_440_000],
    [4_500_000, 3_160_000],
    [4_502_999, 3_160_000],
    [6_600_000, 4_840_000],
    [8_500_000, 6_550_000],
    [10_000_000, 8_050_000],
  ])('gross %i gives %i', (gross, income) => {
    expect(salaryIncome(gross, rules)).toBe(income)
  })
})

describe('income tax 2026', () => {
  it.each([
    ['nobody', [], 75_000],
    ['sister only', SISTER, 42_800],
    ['sister and one parent', SISTER_PARENT, 23_400],
    ['all three', ALL_THREE, 4_000],
  ])('%s', (_, dependents, tax) => {
    expect(incomeTax({ ...PAY, dependents }, rules).tax).toBe(tax)
  })

  it('shows each step, ending on the tax', () => {
    const r = incomeTax({ ...PAY, dependents: [] }, rules)
    expect(r.salaryIncome).toBe(3_160_000)
    expect(r.deductions.basic).toBe(1_040_000)
    expect(r.taxable).toBe(1_470_000)
    expect(r.baseTax).toBe(73_500)
    expect(r.steps.at(-1).amount).toBe(75_000)
  })

  it('uses the basic deduction for the income band', () => {
    // Salary income just over 4,890,000 drops to 670,000.
    const high = incomeTax({ gross: 7_000_000, socialInsurance: 0 }, rules)
    expect(high.salaryIncome).toBe(5_200_000)
    expect(high.deductions.basic).toBe(670_000)
  })

  it('switches bracket at 1,950,000 taxable', () => {
    const at = (taxable) => {
      const b = rules.incomeTax.brackets.value.find((x) => taxable <= x.upTo)
      return Math.floor(taxable * b.rate - b.minus)
    }
    expect(at(1_949_000)).toBe(97_450)
    expect(at(1_950_000)).toBe(97_500)
  })

  it('never goes below zero', () => {
    expect(incomeTax({ gross: 1_000_000, socialInsurance: 150_000, dependents: ALL_THREE }, rules).tax).toBe(0)
  })
})

describe('resident tax on 2026 income', () => {
  it.each([
    ['nobody', [], 210_500],
    ['sister only', SISTER, 156_500],
    ['sister and one parent', SISTER_PARENT, 121_000],
    ['all three', ALL_THREE, 85_500],
  ])('%s', (_, dependents, tax) => {
    expect(residentTax({ ...PAY, dependents }, rules).tax).toBe(tax)
  })

  it('applies the adjustment credit floor above 2,000,000 taxable', () => {
    const r = residentTax({ ...PAY, dependents: [] }, rules)
    expect(r.taxable).toBe(2_080_000)
    expect(r.adjustment).toBe(2_500)
  })

  it('lets the flat amount be changed for another city', () => {
    expect(residentTax({ ...PAY, dependents: [], flat: 6_200 }, rules).tax).toBe(211_700)
  })

  it('charges nothing under the low-income limit', () => {
    const r = residentTax({ gross: 1_100_000, socialInsurance: 0 }, rules)
    expect(r.exempt).toBe('all')
    expect(r.tax).toBe(0)
  })

  it('counts a child under 16 for the limit but gives no deduction', () => {
    const withChild = residentTax({ gross: 2_400_000, socialInsurance: 300_000, dependents: ['under16'] }, rules)
    const alone = residentTax({ gross: 2_400_000, socialInsurance: 300_000, dependents: [] }, rules)
    expect(withChild.deductions.dependents).toBe(0)
    expect(withChild.taxable).toBe(alone.taxable)
  })
})

describe('estimate', () => {
  it('adds both taxes and labels the result an estimate', () => {
    const e = estimate({ ...PAY, dependents: SISTER_PARENT }, 2026)
    expect(e.ok).toBe(true)
    expect(e.label).toBe('Estimate')
    expect(e.total).toBe(23_400 + 121_000)
  })

  it('names the unverified rules it relied on', () => {
    const paths = estimate({ ...PAY, dependents: [] }, 2026).unverified.map((u) => u.path)
    expect(paths).toContain('incomeTax.stepRounding')
    expect(paths).toContain('incomeTax.finalRounding')
  })

  it('refuses a year with no checked rules instead of borrowing one', () => {
    const e = estimate({ ...PAY, dependents: [] }, 2027)
    expect(e.ok).toBe(false)
    expect(e.warning).toBe(noRulesWarning(2027))
    expect(e.incomeTax).toBeUndefined()
  })
})

describe('scenarios', () => {
  it('shows the saving next to the cash that must be sent', () => {
    const r = compareScenarios(
      PAY,
      [
        { name: 'Nobody', dependents: [], cashToSend: 0 },
        { name: 'Sister only', dependents: SISTER, cashToSend: 0 },
        { name: 'All three', dependents: ALL_THREE, cashToSend: 760_000 },
      ],
      2026
    )
    expect(r.rows.map((x) => x.total)).toEqual([285_500, 199_300, 89_500])
    expect(r.rows[2].saved).toBe(196_000)
    expect(r.rows[2].net).toBe(196_000 - 760_000)
  })
})

describe('the 2026 rule file', () => {
  it('gives every rule an official source, a year and the day it was checked', () => {
    const list = allRules(rules)
    expect(list.length).toBeGreaterThan(20)
    for (const [path, r] of list) {
      expect(r.year, path).toBe(2026)
      expect(r.checked, path).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(['official', 'derived', 'unverified'], path).toContain(r.status)
      expect(r.sources.length, path).toBeGreaterThan(0)
      for (const url of r.sources) expect(url, path).toMatch(/^https:\/\/www\.(nta|mof|mhlw|nenkin|kyoukaikenpo|city\.[a-z.]+)\.(go\.jp|or\.jp|jp|lg\.jp)\//)
    }
  })

  it('says why each unverified rule is unverified', () => {
    for (const [path, r] of allRules(rules)) if (r.status === 'unverified') expect(r.note, path).toBeTruthy()
  })
})
