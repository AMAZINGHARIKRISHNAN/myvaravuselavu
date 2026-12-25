import { describe, it, expect } from 'vitest'
import {
  bookCsv,
  lineHistory,
  monthBars,
  payBook,
  previousSlip,
  slipColumn,
  slipFigures,
  slipYears,
  whyChanged,
  yearTotals,
} from './payslipBook'
import { toCsv } from './csv'

// Invented figures in the shape of a real three-column slip.
const slip = (period, { base = 250000, health = 12000, pension = 22000, income = 5000, resident = 0, housing = 30000, kind } = {}) => {
  const payments = [
    { ja: '基本給(月給者)', en: 'Base pay (monthly)', amount: base },
    { ja: '食事補助費', en: 'Meal subsidy', amount: 8000 },
  ]
  const deductions = [
    { ja: '健康保険料', en: 'Health insurance', amount: health },
    { ja: '厚生年金保険料', en: 'Pension (employees)', amount: pension },
    { ja: '所得税', en: 'Income tax', amount: income },
    ...(resident ? [{ ja: '住民税', en: 'Resident tax', amount: resident }] : []),
    { ja: '社宅使用料', en: 'Company housing rent', amount: housing },
  ]
  const gross = payments.reduce((s, l) => s + l.amount, 0)
  const taken = deductions.reduce((s, l) => s + l.amount, 0)
  return { kind, period, payments, deductions, attendance: [], totals: { gross, deductions: taken, net: gross - taken } }
}

const bonus = (period, amount = 400000) => ({
  kind: 'bonus',
  period,
  payments: [{ ja: '賞与', en: 'Bonus', amount }],
  deductions: [
    { ja: '健康保険料', en: 'Health insurance', amount: 20000 },
    { ja: '所得税', en: 'Income tax', amount: 30000 },
  ],
  totals: { gross: amount, deductions: 50000, net: amount - 50000 },
})

describe('one slip in figures', () => {
  it('splits deductions into tax, insurance and the rest', () => {
    expect(slipFigures(slip('2026-03'))).toEqual({
      gross: 258000,
      net: 189000,
      tax: 5000,
      social: 34000,
      other: 30000,
      government: 39000,
      deductions: 69000,
    })
  })

  it('counts a line typed in English by its English name', () => {
    const typed = { period: '2026-04', payments: [{ ja: 'Base pay', en: 'Base pay', amount: 100 }], deductions: [{ ja: 'Income tax', en: 'Income tax', amount: 10 }], totals: {} }
    expect(slipFigures(typed)).toMatchObject({ tax: 10, government: 10, net: 90 })
  })

  it('reads slips saved in the old fixed-key shape', () => {
    const old = { period: '2025-09', gross: 300000, net: 250000, allowances: { base: 300000 }, deductions: { health: 15000, incomeTax: 35000 } }
    expect(slipFigures(old)).toMatchObject({ gross: 300000, net: 250000, tax: 35000, social: 15000 })
  })
})

describe('a year of pay', () => {
  const slips = [slip('2026-01'), slip('2026-02'), bonus('2026-02'), slip('2025-12')]

  it('adds every slip of the year and shows the bonus on its own', () => {
    const y = yearTotals(slips, 2026)
    expect(y).toMatchObject({ slips: 3, months: 2, bonuses: 1, bonusGross: 400000, bonusNet: 350000 })
    expect(y.gross).toBe(258000 * 2 + 400000)
    expect(y.government).toBe(39000 * 2 + 50000)
    expect(y.governmentPct).toBeCloseTo(128000 / 916000)
    expect(slipYears(slips)).toEqual([2026, 2025])
  })

  it('stacks each month into one bar, bonus included', () => {
    const bars = monthBars(slips, 2026)
    expect(bars.map((b) => b.period)).toEqual(['2026-01', '2026-02'])
    expect(bars[1]).toMatchObject({ gross: 658000, bonus: 400000, net: 189000 + 350000 })
    expect(bars[1].net + bars[1].tax + bars[1].social + bars[1].other).toBe(bars[1].gross)
  })
})

describe('the month-by-month table', () => {
  it('has a row per item and a column per slip, bonus as its own column', () => {
    const book = payBook([slip('2026-02'), bonus('2026-02'), slip('2026-01')])
    expect(book.columns.map((c) => c.id)).toEqual(['2026-01', '2026-02', '2026-02-bonus'])
    expect(book.rows[0]).toMatchObject({ group: 'payments', en: 'Base pay (monthly)' })
    const health = book.rows.find((r) => r.ja === '健康保険料')
    expect(health).toMatchObject({ group: 'social', total: 44000 })
    expect(health.cells).toEqual({ '2026-01': 12000, '2026-02': 12000, '2026-02-bonus': 20000 })
    expect(book.rows.map((r) => r.group)).toEqual(['payments', 'payments', 'payments', 'tax', 'social', 'social', 'other'])
  })

  it('keeps one row when a line is printed two ways', () => {
    const a = slip('2026-01')
    const b = slip('2026-02')
    b.deductions[0] = { ja: '健康保険', en: '', amount: 13000 }
    const health = payBook([a, b]).rows.filter((r) => r.group === 'social' && /健康/.test(r.ja))
    expect(health).toHaveLength(1)
    expect(health[0].cells).toEqual({ '2026-01': 12000, '2026-02': 13000 })
  })

  it('gives one item its history, with changes between salary months only', () => {
    const book = payBook([slip('2026-01'), slip('2026-02', { health: 13000 }), bonus('2026-02'), slip('2026-03', { health: 13000 })])
    const health = lineHistory(book.rows.find((r) => r.ja === '健康保険料'), book.columns)
    expect(health.points.map((p) => p.change ?? null)).toEqual([null, 1000, null, 0])
    expect(health.average).toBe(12667)
    expect(health.highest).toMatchObject({ amount: 13000, period: '2026-02' })
    expect(health.lowest).toMatchObject({ amount: 12000, period: '2026-01' })
    expect(health.total).toBe(58000)
  })

  it('downloads as a table Excel opens, all in English', () => {
    const { rows, columns } = bookCsv([slip('2026-01'), bonus('2026-02'), slip('2025-12')], 2026)
    const csv = toCsv(rows, columns)
    const [header, ...lines] = csv.replace(/^\uFEFF/, '').split('\n')
    expect(header).toBe('Item,Type,Jan 2026,Feb 2026 bonus,Total 2026')
    expect(lines).toContain('Base pay (monthly),Pay,250000,,250000')
    expect(lines).toContain('Income tax,Tax,5000,30000,35000')
    expect(lines).toContain('To the government,Total,39000,50000,89000')
    expect(lines).toContain('Take-home,Total,189000,350000,539000')
    expect(csv).not.toMatch(/[\u3040-\u30ff\u3400-\u9fff]/)
  })
})

describe('why take-home changed', () => {
  it('lists each change by what it did to take-home, biggest first', () => {
    const why = whyChanged(slip('2026-06', { resident: 9000, base: 255000 }), slip('2026-05'))
    expect(why.netChange).toBe(5000 - 9000)
    expect(why.items.map((i) => [i.en, i.effect])).toEqual([
      ['Resident tax', -9000],
      ['Base pay (monthly)', 5000],
    ])
    expect(why.items[0]).toMatchObject({ isNew: true, group: 'tax', before: 0, now: 9000 })
    expect(why.items.reduce((s, i) => s + i.effect, 0)).toBe(why.netChange)
  })

  it('compares a bonus with the bonus before, never with a salary month', () => {
    const slips = [slip('2026-05'), bonus('2025-12'), slip('2026-06'), bonus('2026-06')]
    expect(slipColumn(previousSlip(slips, bonus('2026-06')))).toBe('2025-12-bonus')
    expect(slipColumn(previousSlip(slips, slip('2026-06')))).toBe('2026-05')
    expect(previousSlip(slips, slip('2026-05'))).toBeNull()
    expect(whyChanged(slip('2026-05'), null)).toBeNull()
  })
})
