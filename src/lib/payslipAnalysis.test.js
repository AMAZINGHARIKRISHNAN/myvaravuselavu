import { describe, it, expect } from 'vitest'
import { netOf, monthlyPayAndSend, sendingSummary, compareSlips } from './payslipAnalysis'

const slip = (period, over = {}) => ({
  period,
  payments: [{ ja: '基本給', en: 'Base pay', amount: 300000 }],
  deductions: [{ ja: '所得税', en: 'Income tax', amount: 40000 }],
  totals: { gross: 300000, deductions: 40000, net: 260000, ...over },
})

const transfer = (date, sent, received, fee = 0) => ({
  date: new Date(date),
  amountSent: sent,
  amountReceived: received,
  fee,
})

describe('netOf', () => {
  it('prefers 差引支給額', () => {
    expect(netOf(slip('2025-10'))).toBe(260000)
  })

  it('falls back to gross − deductions when the net line was missed', () => {
    expect(netOf({ totals: { gross: 300000, deductions: 40000 } })).toBe(260000)
  })

  it('uses 現金支給額 when that is the figure printed', () => {
    expect(netOf({ totals: { cash: 440000, gross: 650000 } })).toBe(440000)
  })

  it('still reads slips saved in the old fixed-key shape', () => {
    expect(netOf({ net: 240000, gross: 280000 })).toBe(240000)
  })

  it('returns null rather than inventing a figure', () => {
    expect(netOf({ totals: {} })).toBe(null)
    expect(netOf(null)).toBe(null)
  })

  it('is not fooled by an in-kind benefit inflating gross', () => {
    // A slip with an in-kind benefit: ¥650,000 gross, ¥440,000 actually paid.
    expect(netOf({ totals: { gross: 650000, deductions: 210000, net: 440000 } })).toBe(440000)
  })
})

describe('monthlyPayAndSend', () => {
  const slips = [slip('2025-10'), slip('2025-11')]
  const transfers = [
    transfer('2025-10-20', 100000, 55000),
    transfer('2025-10-28', 50000, 27000),
    transfer('2025-11-20', 80000, 45600),
  ]

  it('joins each month’s pay to what went home that month', () => {
    const rows = monthlyPayAndSend({ slips, transfers })
    expect(rows.map((r) => r.period)).toEqual(['2025-10', '2025-11'])
    expect(rows[0].sent).toBe(150000)
    expect(rows[0].received).toBe(82000)
    expect(rows[0].transferCount).toBe(2)
  })

  it('reports the EFFECTIVE rate, so fees are inside it', () => {
    const rows = monthlyPayAndSend({
      slips: [slip('2025-10')],
      transfers: [transfer('2025-10-20', 100000, 55000, 800)],
    })
    expect(rows[0].rate).toBeCloseTo(0.55, 5)
  })

  it('works out what was kept and what share went home', () => {
    const rows = monthlyPayAndSend({ slips, transfers })
    expect(rows[0].kept).toBe(260000 - 150000)
    expect(rows[0].sentPct).toBeCloseTo(150000 / 260000, 5)
  })

  it('includes a month with transfers but no payslip yet', () => {
    const rows = monthlyPayAndSend({ slips: [], transfers })
    expect(rows).toHaveLength(2)
    expect(rows[0].net).toBe(null)
    expect(rows[0].kept).toBe(null)
  })

  it('includes a month with a payslip but no transfers', () => {
    const rows = monthlyPayAndSend({ slips: [slip('2025-12')], transfers: [] })
    expect(rows[0].sent).toBe(0)
    expect(rows[0].rate).toBe(null)
    expect(rows[0].kept).toBe(260000)
  })

  it('is empty rather than throwing on no data at all', () => {
    expect(monthlyPayAndSend()).toEqual([])
  })
})

describe('sendingSummary', () => {
  const rows = monthlyPayAndSend({
    slips: [slip('2025-10'), slip('2025-11'), slip('2025-12')],
    transfers: [
      transfer('2025-10-20', 100000, 58000), // rate 0.58 — best
      transfer('2025-11-20', 100000, 55000), // rate 0.55
      transfer('2025-12-20', 100000, 52000), // rate 0.52 — worst
    ],
  })

  it('totals what was earned, sent and received', () => {
    const s = sendingSummary(rows)
    expect(s.totalNet).toBe(780000)
    expect(s.totalSent).toBe(300000)
    expect(s.totalReceived).toBe(165000)
    expect(s.totalKept).toBe(480000)
  })

  it('names the best and worst months for the rate', () => {
    const s = sendingSummary(rows)
    expect(s.best.period).toBe('2025-10')
    expect(s.worst.period).toBe('2025-12')
  })

  it('prices what the timing cost, in rupees', () => {
    const s = sendingSummary(rows)
    // avg 0.55, best 0.58 → 300,000 yen × 0.03 = ₹9,000 left on the table
    expect(s.rupeesLostToTiming).toBe(9000)
  })

  it('says what share of take-home went home', () => {
    const s = sendingSummary(rows)
    expect(s.sentPct).toBeCloseTo(300000 / 780000, 5)
    expect(s.keptPct).toBeCloseTo(480000 / 780000, 5)
  })

  it('handles no transfers without dividing by zero', () => {
    const s = sendingSummary(monthlyPayAndSend({ slips: [slip('2025-10')], transfers: [] }))
    expect(s.avgRate).toBe(null)
    expect(s.best).toBe(null)
    expect(s.rupeesLostToTiming).toBe(0)
  })
})

describe('compareSlips', () => {
  const june = {
    deductions: [
      { ja: '住民税', en: 'Resident tax', amount: 24000 },
      { ja: '所得税', en: 'Income tax', amount: 40000 },
    ],
  }
  const may = {
    deductions: [
      { ja: '住民税', en: 'Resident tax', amount: 12000 },
      { ja: '所得税', en: 'Income tax', amount: 40000 },
      { ja: '組合費', en: 'Union dues', amount: 500 },
    ],
  }

  it('ranks lines by how much they moved', () => {
    const rows = compareSlips(june, may)
    expect(rows[0].ja).toBe('住民税')
    expect(rows[0].delta).toBe(12000)
  })

  it('marks a line that stopped appearing', () => {
    const stopped = compareSlips(june, may).find((r) => r.ja === '組合費')
    expect(stopped.stopped).toBe(true)
    expect(stopped.delta).toBe(-500)
  })

  it('marks a line that is new this month', () => {
    const rows = compareSlips(may, { deductions: [{ ja: '所得税', amount: 40000 }] })
    expect(rows.find((r) => r.ja === '住民税').isNew).toBe(true)
  })

  it('compares against nothing without throwing', () => {
    expect(compareSlips(june, null)).toHaveLength(2)
  })
})

describe('spending joins in alongside pay and remittances', () => {
  const slips = [slip('2025-10'), slip('2025-11')] // net 260,000 each
  const transfers = [transfer('2025-10-20', 100000, 55000)]
  const expenses = [
    { date: new Date('2025-10-05'), amount: 40000, country: 'JP' },
    { date: new Date('2025-10-18'), amount: 15000 }, // no country → yen
    { date: new Date('2025-11-02'), amount: 30000, country: 'JP' },
  ]

  it('totals yen spending per month', () => {
    const rows = monthlyPayAndSend({ slips, transfers, expenses })
    expect(rows[0].spent).toBe(55000)
    expect(rows[1].spent).toBe(30000)
  })

  it('leaves rupee spending out of the yen total', () => {
    const rows = monthlyPayAndSend({
      slips: [slip('2025-10')],
      expenses: [
        { date: new Date('2025-10-05'), amount: 40000, country: 'JP' },
        { date: new Date('2025-10-06'), amount: 9000, country: 'IN' },
      ],
    })
    expect(rows[0].spent).toBe(40000)
  })

  it('works out what was actually left: net − sent − spent', () => {
    const rows = monthlyPayAndSend({ slips, transfers, expenses })
    expect(rows[0].left).toBe(260000 - 100000 - 55000)
    expect(rows[1].left).toBe(260000 - 0 - 30000)
  })

  it('never counts a transfer as spending too', () => {
    const rows = monthlyPayAndSend({ slips, transfers, expenses })
    expect(rows[0].sent).toBe(100000)
    expect(rows[0].spent).toBe(55000)
    expect(rows[0].sent + rows[0].spent + rows[0].left).toBe(rows[0].net)
  })

  it('summarises income, sent, spent and left across the period', () => {
    const s = sendingSummary(monthlyPayAndSend({ slips, transfers, expenses }))
    expect(s.totalNet).toBe(520000)
    expect(s.totalSent).toBe(100000)
    expect(s.totalSpent).toBe(85000)
    expect(s.totalLeft).toBe(335000)
    expect(s.spentPct).toBeCloseTo(85000 / 520000, 5)
  })

  it('shows a negative when a month cost more than it paid', () => {
    const s = sendingSummary(
      monthlyPayAndSend({
        slips: [slip('2025-10')],
        transfers: [transfer('2025-10-20', 200000, 110000)],
        expenses: [{ date: new Date('2025-10-05'), amount: 120000, country: 'JP' }],
      })
    )
    expect(s.totalLeft).toBe(260000 - 200000 - 120000)
    expect(s.totalLeft).toBeLessThan(0)
  })

  it('a month with only spending still appears', () => {
    const rows = monthlyPayAndSend({
      slips: [],
      expenses: [{ date: new Date('2026-01-09'), amount: 5000, country: 'JP' }],
    })
    expect(rows).toHaveLength(1)
    expect(rows[0].spent).toBe(5000)
    expect(rows[0].left).toBe(null)
  })
})

// A move between your own yen accounts is not money sent home.
describe('self-transfers are not remittances', () => {
  const accounts = [
    { label: 'MUFJ', country: 'JP' },
    { label: 'Rakuten', country: 'JP' },
    { label: 'ICICI', country: 'IN' },
    { label: 'SBI', country: 'IN' },
  ]
  const on = new Date(2025, 9, 26)

  it('counts only yen that left for India', () => {
    const transfers = [
      { date: on, amountSent: 100000, amountReceived: 56000, fromAccount: 'MUFJ', toAccount: 'ICICI' },
      { date: on, amountSent: 30000, fromAccount: 'MUFJ', toAccount: 'Rakuten' },
      { date: on, amountSent: 5000, amountReceived: 5000, fromAccount: 'ICICI', toAccount: 'SBI' },
    ]
    const [row] = monthlyPayAndSend({ transfers, accounts })
    expect(row.sent).toBe(100000)
    expect(row.received).toBe(56000)
    expect(row.transferCount).toBe(1)
  })

  it('keeps a remittance with no accounts recorded', () => {
    const [row] = monthlyPayAndSend({ transfers: [{ date: on, amountSent: 80000, amountReceived: 45000 }], accounts })
    expect(row.sent).toBe(80000)
  })
})
