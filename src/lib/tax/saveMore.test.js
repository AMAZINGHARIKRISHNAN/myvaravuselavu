import { describe, expect, it } from 'vitest'
import { estimate } from './engine'
import { rulesFor } from './rules'
import { NEVER_DO, NEVER_DO_CONSEQUENCE, fiveYearCounter, hometownLimit, saveMoreCards } from './saveMore'

// Made-up pay, the same as engine.test.js. No real figures.
const rules = rulesFor(2026)
const PAY = { gross: 4_500_000, socialInsurance: 650_000, dependents: [] }
const ALL_THREE = ['specific', 'general', 'general']
const cards = (extra = {}) => saveMoreCards({ year: 2026, rules, input: PAY, arrivalDate: '2023-04-01', today: '2026-12-26', ...extra })
const card = (id, extra) => cards(extra).find((c) => c.id === id)
const textOf = (c) => [c.title, c.what, c.eligible.text, c.risk, c.deadline, c.savingLabel, c.cashLabel, ...c.steps, ...c.notes].join(' ')

describe('save more cards', () => {
  it('returns every card with the full shape', () => {
    const list = cards()
    expect(list.map((c) => c.id).sort()).toEqual(['family', 'fiveYear', 'hometown', 'ideco', 'january1', 'life', 'medical', 'nisa', 'pension', 'refund'])
    for (const c of list) {
      expect(c.title, c.id).toBeTruthy()
      expect(c.what, c.id).toBeTruthy()
      expect(c.eligible.text, c.id).toBeTruthy()
      expect(c.risk, c.id).toBeTruthy()
      expect(c.deadline, c.id).toBeTruthy()
      expect(c.steps.length, c.id).toBeGreaterThan(1)
      expect(c.link, c.id).toMatch(/^https:\/\/www\./)
      expect(Array.isArray(c.notes), c.id).toBe(true)
      expect(typeof c.unverified, c.id).toBe('boolean')
    }
  })

  it('sorts by yearly saving, cards without a figure last', () => {
    const savings = cards().map((c) => c.saving)
    const known = savings.filter((s) => s != null)
    expect(known).toEqual([...known].sort((a, b) => b - a))
    expect(savings.slice(known.length).every((s) => s == null)).toBe(true)
    expect(known.length).toBe(3)
  })

  it('works out the iDeCo saving with the engine', () => {
    const yearly = rules.saving.idecoMonthlyCap.value * 12
    const without = estimate(PAY, 2026).total
    const withIt = estimate({ ...PAY, otherDeductions: yearly }, 2026).total
    const c = card('ideco')
    expect(c.cash).toBe(276_000)
    expect(c.saving).toBe(without - withIt)
    // 5% income tax band plus 10% resident tax on 276,000, less rounding.
    expect(c.saving).toBeGreaterThan(40_000)
    expect(c.saving).toBeLessThan(43_000)
    expect(textOf(c)).toMatch(/full amount is deductible/)
    expect(textOf(c)).toMatch(/locked, normally until age 60/)
    expect(textOf(c)).toMatch(/income tax is already 0, the benefit is mainly resident tax/)
    expect(textOf(c)).toMatch(/rules for leaving Japan/)
    expect(textOf(c)).toContain('¥62,000')
  })

  it('works out the family saving against claiming nobody', () => {
    const c = card('family', { input: { ...PAY, dependents: ALL_THREE } })
    expect(c.saving).toBe(196_000)
    expect(c.cash).toBe(760_000)
    expect(textOf(c)).toContain('¥380,000')
    expect(textOf(c)).toMatch(/separate accounts/i)
    expect(textOf(c)).toMatch(/proof/i)
    // With nobody claimed it shows one general dependent as an example.
    const example = card('family')
    expect(example.savingLabel).toMatch(/example/i)
    expect(example.saving).toBe(estimate(PAY, 2026).total - estimate({ ...PAY, dependents: ['general'] }, 2026).total)
  })

  it('uses the lower resident tax cap for life insurance', () => {
    const c = card('life')
    // 120,000 at 5% x 1.021 income tax, 70,000 at 10% resident tax.
    expect(c.saving).toBe(6_100 + 7_000)
    expect(textOf(c)).toMatch(/never buy insurance just for tax/i)
    expect(textOf(c)).toMatch(/only qualifying contracts count/i)
  })

  it('estimates the hometown donation limit and says it is not a tax cut', () => {
    const { limit, incomePart, rate } = hometownLimit(PAY, rules)
    expect(incomePart).toBe(205_500)
    expect(rate).toBe(0.1)
    // 205,500 x 20% / (90% - 10% x 1.021) + 2,000 = 53,510, rounded down.
    expect(limit).toBe(53_000)
    const c = card('hometown')
    expect(c.saving).toBeNull()
    expect(c.cash).toBe(53_000)
    expect(c.what).toMatch(/NOT a real tax cut/)
    expect(textOf(c)).toContain('¥2,000')
    expect(textOf(c)).toMatch(/one-stop/)
    expect(textOf(c)).toMatch(/tax return/)
    expect(textOf(c)).toMatch(/estimate/i)
  })

  it('gives no limit when there is no resident tax income part', () => {
    expect(hometownLimit({ gross: 1_000_000, socialInsurance: 0, dependents: [] }, rules).limit).toBe(0)
  })

  it('says what each of the other cards must say', () => {
    expect(textOf(card('nisa'))).toMatch(/no tax on investment gains/i)
    expect(textOf(card('nisa'))).toMatch(/does not reduce your salary tax/i)
    expect(textOf(card('nisa'))).toMatch(/can lose value/i)
    expect(textOf(card('nisa'))).toMatch(/broker's rules for leaving Japan/i)
    expect(textOf(card('medical'))).toMatch(/¥100,000 in a year, or over 5% of your income, whichever is lower/)
    expect(textOf(card('medical'))).toMatch(/self-medication/)
    expect(textOf(card('medical'))).toContain('¥100,000: only costs above it')
    expect(textOf(card('refund'))).toMatch(/within 5 years/)
    expect(card('refund').deadline).toContain('December 31, 2031')
    const p = textOf(card('pension'))
    expect(p).toMatch(/only after leaving Japan/i)
    expect(p).toMatch(/within 2 years/)
    expect(p).toMatch(/capped at 60 months/)
    expect(p).toMatch(/20\.42% income tax is withheld/)
    expect(p).toMatch(/tax agent in Japan/)
    expect(p).toMatch(/erases all your past pension coverage/)
    expect(p).toMatch(/India has a social security agreement with Japan/)
    expect(p).toMatch(/compare first/i)
    expect(textOf(card('january1'))).toMatch(/where you live on January 1/)
    expect(textOf(card('january1'))).toMatch(/timing matters/)
    expect(textOf(card('fiveYear'))).toMatch(/5 years or less in Japan in the last 10/)
    expect(textOf(card('fiveYear'))).toMatch(/not paid in or sent to Japan/)
  })

  it('still lists the cards with no payslips, without savings', () => {
    const list = cards({ input: { gross: 0, socialInsurance: 0, dependents: [] } })
    expect(list).toHaveLength(10)
    expect(list.every((c) => c.saving == null)).toBe(true)
    expect(list.find((c) => c.id === 'hometown').cash).toBeNull()
  })

  it('flags figures that lean on unverified rules', () => {
    // The engine's rounding rules are unverified, so engine figures are flagged.
    expect(card('ideco').unverified).toBe(true)
    expect(card('nisa').unverified).toBe(false)
    const shaky = { ...rules, saving: { ...rules.saving, nisa: { ...rules.saving.nisa, status: 'unverified', note: 'test' } } }
    expect(card('nisa', { rules: shaky }).unverified).toBe(true)
  })

  it('returns nothing without rules', () => {
    expect(saveMoreCards({ year: 2025, rules: null, input: PAY })).toEqual([])
  })
})

describe('five-year counter', () => {
  it('counts days and says when the five years end', () => {
    const c = fiveYearCounter('2023-04-01', '2026-12-26', rules)
    expect(c.daysInJapan).toBe(1365)
    expect(c.yearsText).toBe('3 years 8 months')
    expect(c.underFive).toBe(true)
    expect(c.endsOn).toBe('2028-04-01')
  })

  it('turns over after five years', () => {
    expect(fiveYearCounter('2021-12-26', '2026-12-26', rules).underFive).toBe(true)
    const over = fiveYearCounter('2021-12-25', '2026-12-26', rules)
    expect(over.underFive).toBe(false)
    expect(over.yearsText).toBe('5 years 0 months')
    expect(card('fiveYear', { arrivalDate: '2021-12-25' }).eligible.ok).toBe(false)
  })

  it('needs a real arrival date, not in the future', () => {
    expect(fiveYearCounter('', '2026-12-26', rules)).toBeNull()
    expect(fiveYearCounter('2026-02-31', '2026-12-26', rules)).toBeNull()
    expect(fiveYearCounter('2027-01-01', '2026-12-26', rules)).toBeNull()
    expect(card('fiveYear', { arrivalDate: '' }).eligible.ok).toBeNull()
  })
})

describe('never do this', () => {
  it('lists the five things and the consequence', () => {
    const all = NEVER_DO.join(' ')
    expect(NEVER_DO).toHaveLength(5)
    expect(all).toMatch(/without sending them the required money/)
    expect(all).toMatch(/getting it back/)
    expect(all).toMatch(/cash with no receipt/)
    expect(all).toMatch(/one transfer for two people/)
    expect(all).toMatch(/hiding income/i)
    expect(NEVER_DO_CONSEQUENCE).toMatch(/penalties and interest/)
    expect(NEVER_DO_CONSEQUENCE).toMatch(/permanent residency/)
  })
})

describe('no tax number is typed into the text', () => {
  it('follows the rules when they change', () => {
    const changed = {
      ...rules,
      saving: {
        ...rules.saving,
        hometownSelfPay: { ...rules.saving.hometownSelfPay, value: 3_000 },
        refundYears: { ...rules.saving.refundYears, value: 7 },
        pensionLumpSum: { ...rules.saving.pensionLumpSum, value: { ...rules.saving.pensionLumpSum.value, maxMonths: 96, claimYears: 3 } },
      },
    }
    expect(textOf(card('hometown', { rules: changed }))).toContain('¥3,000')
    expect(textOf(card('hometown', { rules: changed }))).not.toContain('¥2,000')
    expect(textOf(card('refund', { rules: changed }))).toMatch(/within 7 years/)
    expect(textOf(card('pension', { rules: changed }))).toMatch(/capped at 96 months/)
    expect(textOf(card('pension', { rules: changed }))).toMatch(/within 3 years/)
  })
})
