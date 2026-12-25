import { monthTotals } from './money'
import { describe, it, expect } from 'vitest'
import { alreadyLogged, auditId, auditRecord, billOps, billsTotal, billsToLog, changedSinceClose, latestAudit } from './audit'

describe('bills', () => {
  const rows = [
    { key: 'rent', label: 'Rent', checked: true, amount: '65000' },
    { key: 'water', label: 'Water', checked: true, amount: '' }, // ticked, no amount yet
    { key: 'gas', label: 'Gas', checked: false, amount: '3000' }, // unticked
    { key: 'elec_gas', label: 'Electricity + Gas', checked: true, amount: '9800' },
  ]

  it('totals only ticked bills with amounts', () => {
    expect(billsTotal(rows)).toBe(65000 + 9800)
  })

  it('lists only what can actually be logged', () => {
    expect(billsToLog(rows)).toEqual([
      { label: 'Rent', amount: 65000 },
      { label: 'Electricity + Gas', amount: 9800 },
    ])
  })
})

describe('monthTotals', () => {
  it('adds up income, JP expenses and transfers into saved', () => {
    const t = monthTotals({
      income: [{ amount: 200000 }],
      expenses: [{ amount: 30000 }, { amount: 5000, country: 'IN' }],
      transfers: [{ amountSent: 50000 }],
    })
    expect(t.income).toBe(200000)
    expect(t.expenses).toBe(30000) // INR expense excluded from the yen line
    expect(t.transfers).toBe(50000)
    expect(t.saved).toBe(120000)
    expect(t.savingsRate).toBeCloseTo(0.6)
  })
})

describe('logging the bills', () => {
  const rows = [
    { key: 'rent', label: 'Rent', checked: true, amount: '65000' },
    { key: 'water', label: 'Water', checked: true, amount: '' },
    { key: 'gas', label: 'Gas', checked: true, amount: '3200' },
  ]
  const monthEnd = new Date(2026, 10, 30, 23, 59)

  // One list of writes for one commit: all of them land or none do, so a
  // retry after a failure can never post a bill twice.
  it('builds every ready bill as one batch of expenses', () => {
    const ops = billOps(rows, { paidFrom: 'MUFJ', date: monthEnd, monthLabel: 'November 2026' })
    expect(ops).toHaveLength(2)
    expect(ops[0]).toEqual({
      op: 'set',
      name: 'expenses',
      data: {
        amount: 65000,
        category: 'Bills',
        country: 'JP',
        paymentMethod: 'MUFJ',
        store: 'Rent',
        note: 'November 2026 bill',
        date: monthEnd,
      },
    })
    expect(ops[1].data).toMatchObject({ amount: 3200, store: 'Gas' })
  })

  it('builds nothing when nothing is ready', () => {
    expect(billOps([{ key: 'rent', checked: false, amount: '1' }])).toEqual([])
  })
})

describe('closing the month', () => {
  const totals = { income: 300000, expenses: 120000, transfers: 50000, saved: 130000 }
  const rows = [
    { key: 'rent', checked: true },
    { key: 'gas', checked: false },
  ]

  // Today's balances are not a past month's closing balances, and nothing
  // ever read them back, so they are no longer written.
  it('records only what the audit screen reads back', () => {
    const closedAt = new Date(2026, 11, 3)
    const rec = auditRecord({ monthKey: '2026-11', billRows: rows, totals, closedAt, date: new Date(2026, 10, 30) })
    expect(rec).toEqual({
      monthKey: '2026-11',
      billKeys: ['rent'],
      income: 300000,
      expenses: 120000,
      transfers: 50000,
      saved: 130000,
      closedAt,
      date: new Date(2026, 10, 30),
    })
    expect(rec).not.toHaveProperty('balances')
  })

  it('closes each month under one id, so closing again replaces it', () => {
    expect(auditId('2026-11')).toBe('audit-2026-11')
  })

  it('reads the newest close of a month, including older multi-record months', () => {
    const audits = [
      { id: 'old', monthKey: '2026-11', createdAt: new Date(2026, 11, 1), saved: 1 },
      { id: 'new', monthKey: '2026-11', closedAt: new Date(2026, 11, 5), saved: 2 },
      { id: 'other', monthKey: '2026-10', closedAt: new Date(2026, 11, 9) },
    ]
    expect(latestAudit(audits, '2026-11').id).toBe('new')
    expect(latestAudit(audits, '2026-09')).toBe(null)
  })

  it('notices when the month moved after it was closed', () => {
    const closed = auditRecord({ monthKey: '2026-11', totals })
    expect(changedSinceClose(closed, totals)).toBe(false)
    expect(changedSinceClose(closed, { ...totals, expenses: 125000 })).toBe(true)
    // An old record with no totals can't be compared.
    expect(changedSinceClose({ monthKey: '2026-11' }, totals)).toBe(false)
  })
})

// Made-up figures only.
describe('bills already in the month', () => {
  const day = new Date(2026, 11, 26, 12)
  const uploaded = { id: 'e', category: 'Bills', country: 'JP', amount: 8432, store: 'Sample Electric', date: day, utility: { kind: 'electricity' } }
  const byHand = { id: 'w', category: 'Bills', country: 'JP', amount: 3100, store: 'Water', date: day }
  const food = { id: 'f', category: 'Food', country: 'JP', amount: 900, store: 'Sample Mart', date: day }
  const slip = { id: 's', period: '2026-12', deductions: [{ ja: '社宅使用料', en: 'Company housing rent', amount: 30000 }] }

  it('finds an uploaded bill, one logged by hand and rent from the payslip', () => {
    const found = alreadyLogged({ expenses: [uploaded, byHand, food], slips: [slip] })
    expect(Object.keys(found).sort()).toEqual(['elec_gas', 'electricity', 'rent', 'water'])
    expect(found.electricity[0]).toMatchObject({ amount: 8432, company: 'Sample Electric' })
    expect(found.rent[0].source).toBe('payslip')
  })

  it('finds nothing in an empty month', () => {
    expect(alreadyLogged({})).toEqual({})
  })
})
