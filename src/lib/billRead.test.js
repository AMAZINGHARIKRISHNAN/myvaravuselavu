import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('./ai', () => ({ ask: vi.fn(), MODEL_LITE: 'lite' }))

import { ask } from './ai'
import { addDays, BILL_PROMPT, daysBetween, extractBill, isoDay, normaliseBill } from './billRead'

// Made-up bills only.
const electric = {
  kind: 'electricity',
  company: 'Kyushu Electric',
  amount: 8432,
  from: '2026-11-10',
  to: '2026-12-09',
  days: null,
  usage: 312,
  unit: 'kWh',
  lastYearUsage: 280,
  dueDate: '2026-12-26',
  billMonth: '2026-12',
  confidence: 0.92,
}

describe('reading a bill', () => {
  it('keeps the printed figures and works out the days', () => {
    const { ok, bill, problems } = normaliseBill(electric)
    expect(ok).toBe(true)
    expect(problems).toEqual([])
    expect(bill).toEqual({
      kind: 'electricity',
      company: 'Kyushu Electric',
      amount: 8432,
      from: '2026-11-10',
      to: '2026-12-09',
      days: 30,
      usage: 312,
      unit: 'kWh',
      lastYearUsage: 280,
      dueDate: '2026-12-26',
      period: '2026-12',
    })
  })

  it('believes the printed number of days over the two ends', () => {
    expect(normaliseBill({ ...electric, days: 29 }).bill.days).toBe(29)
  })

  it('keeps nothing it was not asked for', () => {
    const { bill } = normaliseBill({ ...electric, name: 'SAMPLE TARO', address: '1-2-3 Sample', customerNo: '123' })
    expect(Object.keys(bill)).not.toContain('name')
    expect(Object.keys(bill)).not.toContain('address')
    expect(Object.keys(bill)).not.toContain('customerNo')
  })

  it('turns m3 into m³ and ignores usage on internet', () => {
    expect(normaliseBill({ ...electric, kind: 'gas', unit: 'm3', usage: 21 }).bill.unit).toBe('m³')
    const net = normaliseBill({ kind: 'internet', amount: 5280, usage: 99, confidence: 0.9 }).bill
    expect(net.usage).toBeNull()
    expect(net.unit).toBe('')
  })

  it('reads the kind from Japanese words too', () => {
    expect(normaliseBill({ ...electric, kind: '電気' }).bill.kind).toBe('electricity')
    expect(normaliseBill({ ...electric, kind: '水道' }).bill.kind).toBe('water')
  })

  it('refuses impossible dates and backwards or overlong periods', () => {
    expect(normaliseBill({ ...electric, from: '2026-02-31' }).bill.from).toBeNull()
    const back = normaliseBill({ ...electric, from: '2026-12-09', to: '2026-11-10' }).bill
    expect([back.from, back.to]).toEqual([null, null])
    const long = normaliseBill({ ...electric, from: '2026-01-01', to: '2026-12-01' }).bill
    expect(long.days).toBeNull()
  })

  it('takes the month from the period end when the bill month is missing', () => {
    expect(normaliseBill({ ...electric, billMonth: null }).bill.period).toBe('2026-12')
  })

  it('is not ok without an amount or with low confidence', () => {
    expect(normaliseBill({ ...electric, amount: null }).ok).toBe(false)
    expect(normaliseBill({ ...electric, confidence: 0.2 }).ok).toBe(false)
    expect(normaliseBill({ confidence: 0 }).problems.length).toBeGreaterThan(0)
  })

  it('accepts amounts written with yen signs and commas', () => {
    expect(normaliseBill({ ...electric, amount: '¥8,432' }).bill.amount).toBe(8432)
  })
})

describe('days', () => {
  it('counts whole days and rejects nonsense', () => {
    expect(daysBetween('2026-11-10', '2026-12-09')).toBe(29)
    expect(daysBetween('2026-12-31', '2027-01-01')).toBe(1)
    expect(daysBetween('nope', '2026-01-01')).toBeNull()
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02')
    expect(isoDay('2026-2-3')).toBe('2026-02-03')
  })
})

describe('asking the model', () => {
  beforeEach(() => ask.mockReset())

  it('sends the bill under its own switch, with the lite model', async () => {
    ask.mockResolvedValue(electric)
    const read = await extractBill('data:image/jpeg;base64,AAAA')
    expect(read.ok).toBe(true)
    expect(ask).toHaveBeenCalledWith(BILL_PROMPT, expect.objectContaining({ feature: 'bills', model: 'lite', json: true }))
  })

  it('tells the model not to copy personal details', () => {
    expect(BILL_PROMPT).toMatch(/Never copy a name, an address, a customer number/)
  })
})
