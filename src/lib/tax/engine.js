// Income tax and resident tax for a salaried employee, from one year's rules.
//
// Every figure comes from lib/tax/rules/<year>.js. Nothing here knows a rate
// or an amount. The results are estimates: an employer's year-end adjustment
// and the city's bill are the real figures.
//
// Dependents are given by kind, worked out by lib/tax/family.js:
//   general, specific (19-22), elderly (70+), elderlyLivingTogether,
//   under16 (no deduction, but counted for the resident tax exemption).
import { noRulesWarning, rulesFor } from './rules'

// Rounds down to a step. The tiny nudge stops 164100.00000000003 or
// 52632.999999 landing on the wrong side of a step.
const floorTo = (n, step) => Math.floor(n / step + 1e-9) * step
const yenFloor = (n) => Math.floor(n + 1e-9)

const KINDS = ['general', 'specific', 'elderly', 'elderlyLivingTogether']

// Records which rules a calculation used, so unverified ones can be named.
function tracker(rules) {
  const used = new Set()
  return {
    take(section, name) {
      const r = rules?.[section]?.[name]
      if (!r) throw new Error(`Missing tax rule ${section}.${name} for ${rules?.year}`)
      used.add(`${section}.${name}`)
      return r.value
    },
    unverified() {
      return [...used]
        .map((path) => {
          const [section, name] = path.split('.')
          return { path, ...rules[section][name] }
        })
        .filter((r) => r.status === 'unverified')
        .map((r) => ({ path: r.path, note: r.note || '' }))
    },
  }
}

// Gross salary to salary income (給与所得).
function salaryIncomeWith(gross, table, onStep) {
  const g = Math.floor(Number(gross) || 0)
  if (g <= 0) return 0
  const row = table.low.find((r) => g < r.below)
  if (row) return row.income ?? Math.max(0, g - row.minus)
  let base = g
  if (g < table.step.below) {
    base = Math.floor(g / table.step.size) * table.step.size
    onStep?.()
  }
  const band = table.bands.find((b) => base <= b.upTo)
  const deduction = band.fixed ?? yenFloor(base * band.rate + band.add)
  return Math.max(0, base - deduction)
}

export function salaryIncome(gross, rules, section = 'incomeTax') {
  return salaryIncomeWith(gross, rules[section].salaryDeduction.value)
}

const bandAmount = (table, income) => table.find((b) => income <= b.upTo).amount

const cleanKinds = (dependents = []) =>
  dependents.map((d) => (typeof d === 'string' ? d : d?.kind)).filter((k) => KINDS.includes(k) || k === 'under16')

export function incomeTax({ gross, socialInsurance = 0, dependents = [], otherDeductions = 0 }, rules, t = tracker(rules)) {
  const table = t.take('incomeTax', 'salaryDeduction')
  const income = salaryIncomeWith(gross, table, () => t.take('incomeTax', 'stepRounding'))
  const basic = bandAmount(t.take('incomeTax', 'basicDeduction'), income)
  const amounts = t.take('incomeTax', 'dependents')
  const kinds = cleanKinds(dependents).filter((k) => k !== 'under16')
  const family = kinds.reduce((sum, k) => sum + amounts[k], 0)
  const social = Math.max(0, Math.floor(Number(socialInsurance) || 0))
  const other = Math.max(0, Math.floor(Number(otherDeductions) || 0))
  const deductions = social + basic + family + other
  const taxable = floorTo(Math.max(0, income - deductions), t.take('incomeTax', 'taxableRounding'))
  const bracket = t.take('incomeTax', 'brackets').find((b) => taxable <= b.upTo)
  const base = Math.max(0, yenFloor(taxable * bracket.rate - bracket.minus))
  const surtax = t.take('incomeTax', 'surtax')
  const tax = floorTo(base * (1 + surtax), t.take('incomeTax', 'finalRounding'))
  return {
    gross: Math.floor(Number(gross) || 0),
    salaryIncome: income,
    deductions: { socialInsurance: social, basic, dependents: family, other, total: deductions },
    taxable,
    rate: bracket.rate,
    baseTax: base,
    tax,
    steps: [
      { label: 'Salary income (gross minus the salary deduction)', amount: income },
      { label: 'Social insurance you paid', amount: -social },
      { label: 'Basic deduction', amount: -basic },
      ...(family ? [{ label: `Family (${kinds.length} ${kinds.length === 1 ? 'person' : 'people'})`, amount: -family }] : []),
      ...(other ? [{ label: 'Other deductions', amount: -other }] : []),
      { label: 'Taxable income, rounded down to 1,000', amount: taxable },
      { label: `Tax at ${Math.round(bracket.rate * 100)}%${bracket.minus ? ` minus ${bracket.minus.toLocaleString('en-US')}` : ''}`, amount: base },
      { label: `Plus ${(surtax * 100).toFixed(1)}% reconstruction surtax, rounded down to 100`, amount: tax },
    ],
  }
}

export function residentTax(
  { gross, socialInsurance = 0, dependents = [], otherDeductions = 0, residentOtherDeductions = null, residentCredit = 0, flat = null },
  rules,
  t = tracker(rules)
) {
  const income = salaryIncomeWith(gross, t.take('residentTax', 'salaryDeduction'), () => t.take('incomeTax', 'stepRounding'))
  const kinds = cleanKinds(dependents)
  const claimed = kinds.filter((k) => k !== 'under16')
  const people = 1 + kinds.length
  const flatAmount = Number.isFinite(Number(flat)) && flat !== null && flat !== '' ? Math.max(0, Math.floor(Number(flat))) : t.take('residentTax', 'flat')

  const limit = (r) => (people > 1 ? r.perPerson * people + r.add : r.single)
  const flatLimit = limit(t.take('residentTax', 'exemptFlat'))
  if (income <= flatLimit) {
    return { salaryIncome: income, taxable: 0, incomePart: 0, adjustment: 0, flat: 0, tax: 0, exempt: 'all', steps: [{ label: 'Income is under the no-tax limit', amount: 0 }] }
  }
  const noIncomePart = income <= limit(t.take('residentTax', 'exemptIncomePart'))

  const basic = bandAmount(t.take('residentTax', 'basicDeduction'), income)
  const amounts = t.take('residentTax', 'dependents')
  const family = claimed.reduce((sum, k) => sum + amounts[k], 0)
  const social = Math.max(0, Math.floor(Number(socialInsurance) || 0))
  // Some deductions are smaller for resident tax (life insurance), so it can
  // be given its own figure. A credit (a hometown donation) comes off the
  // income part itself, never below zero.
  const other = Math.max(0, Math.floor(Number(residentOtherDeductions ?? otherDeductions) || 0))
  const credit = Math.max(0, Math.floor(Number(residentCredit) || 0))
  const taxable = floorTo(Math.max(0, income - social - basic - family - other), t.take('residentTax', 'taxableRounding'))
  const rate = t.take('residentTax', 'rate')

  // Adjustment credit (調整控除): softens the gap between the two taxes'
  // personal deductions.
  const adj = t.take('residentTax', 'adjustment')
  let adjustment = 0
  if (income <= adj.maxIncome && taxable > 0) {
    const gap = adj.differences.basic + claimed.reduce((sum, k) => sum + adj.differences[k], 0)
    const base = taxable <= adj.threshold ? Math.min(gap, taxable) : Math.max(gap - (taxable - adj.threshold), adj.floor)
    adjustment = yenFloor(base * adj.rate)
  }
  const beforeCredit = noIncomePart ? 0 : Math.max(0, floorTo(taxable * rate - adjustment, t.take('residentTax', 'incomePartRounding')))
  const credited = Math.min(credit, beforeCredit)
  const incomePart = beforeCredit - credited
  const tax = incomePart + flatAmount
  return {
    salaryIncome: income,
    deductions: { socialInsurance: social, basic, dependents: family, other },
    taxable,
    incomePart,
    adjustment,
    credit: credited,
    flat: flatAmount,
    tax,
    exempt: noIncomePart ? 'incomePart' : null,
    steps: [
      { label: 'Salary income', amount: income },
      { label: 'Social insurance you paid', amount: -social },
      { label: 'Basic deduction (resident tax)', amount: -basic },
      ...(family ? [{ label: 'Family (resident tax amounts)', amount: -family }] : []),
      ...(other ? [{ label: 'Other deductions', amount: -other }] : []),
      { label: 'Taxable income, rounded down to 1,000', amount: taxable },
      { label: `${Math.round(rate * 100)}% of taxable income`, amount: yenFloor(taxable * rate) },
      { label: 'Adjustment credit', amount: -adjustment },
      ...(noIncomePart ? [{ label: 'Income is under the limit for this part', amount: 0 }] : []),
      ...(credited ? [{ label: 'Credit (hometown donation)', amount: -credited }] : []),
      { label: 'Flat amount', amount: flatAmount },
    ],
  }
}

// Both taxes for one year. `ok: false` when the year has no checked rules:
// nothing is calculated from another year's figures.
export function estimate(input, year) {
  const rules = rulesFor(year)
  if (!rules) return { ok: false, year, warning: noRulesWarning(year) }
  const t = tracker(rules)
  const it = incomeTax(input, rules, t)
  const rt = residentTax(input, rules, t)
  return {
    ok: true,
    year,
    label: 'Estimate',
    incomeTax: it,
    residentTax: rt,
    total: it.tax + rt.tax,
    unverified: t.unverified(),
  }
}

// The same pay with different family claims, side by side. "Saved" is against
// claiming nobody; "cash to send" is what the claim requires, so a saving is
// never mistaken for profit.
export function compareScenarios(input, scenarios, year) {
  const nobody = estimate({ ...input, dependents: [] }, year)
  if (!nobody.ok) return { ok: false, warning: nobody.warning, rows: [] }
  const rows = scenarios.map((s) => {
    const e = estimate({ ...input, dependents: s.dependents }, year)
    const saved = nobody.total - e.total
    const cash = Math.max(0, Math.floor(Number(s.cashToSend) || 0))
    return { name: s.name, incomeTax: e.incomeTax.tax, residentTax: e.residentTax.tax, total: e.total, saved, cashToSend: cash, net: saved - cash }
  })
  return { ok: true, rows, unverified: nobody.unverified }
}
