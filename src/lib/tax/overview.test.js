import { describe, it, expect } from 'vitest'
import { dependentsFrom, familyScenarios, overviewStatus, payBreakdown, taxSummary } from './overview'
import { mergeDeadlines } from './deadlines'

// Invented people and pay.
const card = (nickname, status, kind, more = {}) => ({ person: { id: nickname, nickname }, status: { status, rule: { kind }, missing: [], remaining: null, ...more } })
const figures = { slips: 13, months: 12, gross: 4_100_000, taxable: 4_000_000, social: 600_000, incomeTax: 60_000, residentTax: 90_000, housing: 360_000, other: 40_000, net: 2_950_000 }

describe('tax overview', () => {
  it('claims only people who are ready, and keeps children for resident tax', () => {
    const d = dependentsFrom([card('A', 'ready', 'general'), card('B', 'action', 'specific'), card('C', 'no', 'general'), card('D', 'no', 'under16')])
    expect(d.now).toEqual(['general', 'under16'])
    expect(d.possible).toEqual(['general', 'specific', 'under16'])
  })

  it('gives the four figures, with planned people never counted as saved', () => {
    const s = taxSummary({ year: 2026, figures, cards: [card('A', 'ready', 'general'), card('B', 'action', 'specific')] })
    expect(s.ok).toBe(true)
    expect(s.total).toBe(s.incomeTax + s.residentTax)
    expect(s.saved).toBeGreaterThan(0)
    expect(s.couldSave).toBeGreaterThan(s.saved)
    expect(s.claimed).toBe(1)
    expect(s.claimable).toBe(2)
    expect(s.refund).toBe(figures.incomeTax - s.incomeTax)
    const nobody = taxSummary({ year: 2026, figures, cards: [card('B', 'action', 'specific')] })
    expect(nobody.saved).toBe(0)
  })

  it('shows nothing rather than guess: no payslips, or a year without rules', () => {
    expect(taxSummary({ year: 2026, figures: { slips: 0 }, cards: [] })).toEqual({ ok: false, reason: 'payslips' })
    expect(taxSummary({ year: 2019, figures, cards: [] })).toMatchObject({ ok: false, reason: 'rules' })
  })

  it('does not promise a refund from part of a year', () => {
    expect(taxSummary({ year: 2026, figures: { ...figures, months: 7 }, cards: [] })).toMatchObject({ refund: null, partial: true })
  })

  it('splits gross pay into parts that add up to it', () => {
    const parts = payBreakdown(figures)
    expect(parts.reduce((s, p) => s + p.amount, 0)).toBe(figures.gross)
    expect(parts[0].key).toBe('net')
    expect(payBreakdown({ gross: 0 })).toEqual([])
  })

  it('names the single most urgent thing', () => {
    const deadlines = mergeDeadlines(2026, [], { today: '2026-12-26' })
    const cards = [card('Appa', 'action', 'general', { remaining: 80_000, missing: ['Send ¥80,000 more by December 31'] })]
    expect(overviewStatus({ year: 2026, cards, deadlines, figures, today: '2026-12-26' })).toMatchObject({ tone: 'urgent', text: '5 days left: Last day to send money that counts for this year' })
    expect(overviewStatus({ year: 2026, cards, toReview: [{}, {}], deadlines, figures, today: '2026-08-01' })).toMatchObject({ tone: 'action', text: '2 transfers are not linked to a family member yet' })
    expect(overviewStatus({ year: 2026, cards, deadlines, figures, today: '2026-08-01' }).text).toBe('Appa: send ¥80,000 more by December 31')
    expect(overviewStatus({ year: 2026, cards: [], deadlines, figures, today: '2026-08-01' }).text).toBe('Add the family members you support')
    expect(overviewStatus({ year: 2026, cards: [card('A', 'ready', 'general')], deadlines, figures: { slips: 0 }, today: '2026-08-01' }).text).toBe('Add your 2026 payslips to see your tax')
    expect(overviewStatus({ year: 2026, cards: [card('A', 'ready', 'general')], deadlines, figures, today: '2026-08-01' })).toEqual({ tone: 'good', text: 'All good', action: null })
  })

  it('compares nobody, one, two and all, with the cash each needs', () => {
    const people = [
      { name: 'Appa', kind: 'general', cash: 380_000 },
      { name: 'Amma', kind: 'general', cash: 380_000 },
      { name: 'Thangai', kind: 'specific', cash: 0 },
    ]
    const r = familyScenarios({ year: 2026, input: { gross: 4_000_000, socialInsurance: 600_000 }, people })
    expect(r.rows.map((x) => x.name)).toEqual(['Nobody', 'Thangai', 'Thangai + Appa', 'All 3'])
    expect(r.rows.map((x) => x.cashToSend)).toEqual([0, 0, 380_000, 760_000])
    expect(r.rows[0].saved).toBe(0)
    expect(r.rows[3].saved).toBeGreaterThan(r.rows[2].saved)
    expect(r.rows[3].net).toBe(r.rows[3].saved - 760_000)
    expect(r.rows[1].proofOnly).toBe(1)
  })
})
