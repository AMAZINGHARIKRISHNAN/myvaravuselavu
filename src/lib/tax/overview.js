// What the Overview says: the year's tax in four figures, where the gross pay
// went, and the single most urgent thing to do. Rules come from the engine;
// nothing here knows a rate.
import { compareScenarios, estimate } from './engine'
import { daysLeft, nextDeadline } from './deadlines'
import { yen } from '../../components/tax/labels'

const claimable = (kind) => Boolean(kind) && kind !== 'under16'

// Who can be claimed today, and who could be if everything missing is done.
// Children under 16 give no deduction but still count for the resident tax
// exemption, so they are always passed on.
export function dependentsFrom(cards = []) {
  const under16 = cards.filter((c) => c.status?.rule?.kind === 'under16').map(() => 'under16')
  const now = cards.filter((c) => c.status?.status === 'ready' && claimable(c.status.rule.kind))
  const possible = cards.filter((c) => ['ready', 'action'].includes(c.status?.status) && claimable(c.status.rule.kind))
  return {
    now: [...now.map((c) => c.status.rule.kind), ...under16],
    possible: [...possible.map((c) => c.status.rule.kind), ...under16],
    nowPeople: now.map((c) => c.person),
    possiblePeople: possible.map((c) => c.person),
  }
}

// The four figures. `ok: false` with a reason when there is nothing honest to
// show: no rules for the year, or no payslips yet.
export function taxSummary({ year, figures, cards = [] }) {
  if (!figures?.slips) return { ok: false, reason: 'payslips' }
  const dependents = dependentsFrom(cards)
  const input = { gross: figures.taxable, socialInsurance: figures.social }
  const now = estimate({ ...input, dependents: dependents.now }, year)
  if (!now.ok) return { ok: false, reason: 'rules', warning: now.warning }
  const nobody = estimate({ ...input, dependents: dependents.now.filter((k) => k === 'under16') }, year)
  const possible = estimate({ ...input, dependents: dependents.possible }, year)
  return {
    ok: true,
    input: { ...input, dependents: dependents.now },
    incomeTax: now.incomeTax.tax,
    residentTax: now.residentTax.tax,
    total: now.total,
    saved: nobody.total - now.total,
    couldSave: nobody.total - possible.total,
    claimed: dependents.nowPeople.length,
    claimable: dependents.possiblePeople.length,
    withheld: figures.incomeTax,
    // What the year-end adjustment should give back (or take), once every
    // month of the year is in.
    refund: figures.months === 12 ? figures.incomeTax - now.incomeTax.tax : null,
    partial: figures.months < 12,
    months: figures.months,
    unverified: now.unverified,
    estimate: now,
  }
}

// Where the gross pay went, as parts that add up to it.
export function payBreakdown(figures) {
  if (!figures?.gross) return []
  const parts = [
    ['net', 'Take-home', figures.net],
    ['social', 'Social insurance', figures.social],
    ['incomeTax', 'Income tax', figures.incomeTax],
    ['residentTax', 'Resident tax', figures.residentTax],
    ['housing', 'Rent (company housing)', figures.housing],
    ['other', 'Other deductions', figures.other],
  ]
  return parts.filter(([, , amount]) => amount > 0).map(([key, label, amount]) => ({ key, label, amount, share: amount / figures.gross }))
}

// One line for the top of the page: the most urgent thing, or "All good".
// Order: a date within a week, money not linked to anyone,
// a person who still needs something, payslips missing, then the next date.
export function overviewStatus({ year, cards = [], toReview = [], deadlines = [], figures = null, today }) {
  const next = nextDeadline(deadlines, today)
  const left = next ? daysLeft(next.date, today) : null
  if (next && left <= 7) {
    return { tone: 'urgent', text: left === 0 ? `Today: ${next.title}` : `${left} day${left === 1 ? '' : 's'} left: ${next.title}`, action: next.tab ? { label: 'Open', tab: next.tab } : null }
  }
  if (toReview.length) {
    return { tone: 'action', text: `${toReview.length} transfer${toReview.length === 1 ? ' is' : 's are'} not linked to a family member yet`, action: { label: 'Review', tab: 'family' } }
  }
  const needs = cards.filter((c) => c.status?.status === 'action')
  const short = needs.filter((c) => c.status.remaining > 0).sort((a, b) => b.status.remaining - a.status.remaining)[0]
  if (short) {
    return { tone: 'action', text: `${short.person.nickname}: send ${yen(short.status.remaining)} more by December 31`, action: { label: 'Open Family', tab: 'family' } }
  }
  if (needs.length) {
    return { tone: 'action', text: `${needs[0].person.nickname}: ${needs[0].status.missing[0]}`, action: { label: 'Open Family', tab: 'family' } }
  }
  if (!cards.length) return { tone: 'action', text: 'Add the family members you support', action: { label: 'Open Family', tab: 'family' } }
  if (figures && !figures.slips) return { tone: 'action', text: `Add your ${year} payslips to see your tax`, action: { label: 'Open Payslips', tab: 'payslips' } }
  if (next && left <= 30) return { tone: 'action', text: `${left} days left: ${next.title}`, action: next.tab ? { label: 'Open', tab: next.tab } : null }
  return { tone: 'good', text: 'All good', action: null }
}

// The same pay with more and more of the family claimed, best saving first.
// "Cash to send" is what each claim needs, so a saving is never mistaken for
// profit. A person with no minimum still needs one real transfer as proof.
export function familyScenarios({ year, input, people = [] }) {
  const base = { gross: input.gross, socialInsurance: input.socialInsurance, otherDeductions: input.otherDeductions, residentOtherDeductions: input.residentOtherDeductions, residentCredit: input.residentCredit }
  const alone = people
    .map((p) => {
      const one = compareScenarios(base, [{ name: p.name, dependents: [p.kind], cashToSend: p.cash }], year)
      return { ...p, saved: one.ok ? one.rows[0].saved : 0 }
    })
    .sort((a, b) => b.saved - a.saved || a.cash - b.cash)
  const names = (list) => (list.length === people.length && list.length > 1 ? `All ${list.length}` : list.map((p) => p.name).join(' + '))
  const scenarios = [
    { name: 'Nobody', dependents: [], cashToSend: 0 },
    ...alone.map((_, i) => {
      const list = alone.slice(0, i + 1)
      return { name: names(list), dependents: list.map((p) => p.kind), cashToSend: list.reduce((s, p) => s + p.cash, 0), proofOnly: list.filter((p) => !p.cash).length }
    }),
  ]
  const result = compareScenarios(base, scenarios, year)
  return result.ok ? { ...result, rows: result.rows.map((r, i) => ({ ...r, proofOnly: scenarios[i].proofOnly || 0 })) } : result
}
