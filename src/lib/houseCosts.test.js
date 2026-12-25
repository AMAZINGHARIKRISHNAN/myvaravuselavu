import { describe, it, expect } from 'vitest'
import { addDays } from './billRead'
import {
  billDraftOf,
  billEditOps,
  billNote,
  billSaveOps,
  billsOf,
  billStats,
  dueSoon,
  explainChange,
  findBillMatch,
  fitLine,
  houseItems,
  houseKindOf,
  houseMonths,
  houseSummary,
  isRentLine,
  kindFromName,
  periodWeather,
  predictNext,
  shareOfPay,
  whySentences,
} from './houseCosts'

// Made-up figures only.
const noon = (day) => new Date(`${day}T12:00:00`)
const bill = (id, kind, amount, from, to, usage, extra = {}) => ({
  id,
  category: 'Bills',
  country: 'JP',
  amount,
  store: kind === 'gas' ? 'Sample Gas' : 'Sample Electric',
  date: noon(to),
  utility: { kind, from, to, days: Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1, usage, unit: kind === 'gas' ? 'm³' : 'kWh', lastYearUsage: null, dueDate: null, period: to.slice(0, 7), ...extra },
})

const nov = bill('e1', 'electricity', 6000, '2026-10-10', '2026-11-09', 250)
const dec = bill('e2', 'electricity', 8432, '2026-11-10', '2026-12-09', 312)

const slip = {
  id: 's1',
  period: '2026-11',
  kind: 'salary',
  deductions: [
    { ja: '社宅使用料', en: 'Company housing rent', amount: 15000 },
    { ja: '所得税', en: 'Income tax', amount: 5000 },
  ],
  payments: [{ ja: '住宅手当', en: 'Housing allowance', amount: 10000 }],
  totals: { net: 200000 },
}

describe('what counts as a house cost', () => {
  it('finds rent on a payslip, never the housing allowance', () => {
    expect(isRentLine({ ja: '社宅使用料' })).toBe(true)
    expect(isRentLine({ ja: '家賃' })).toBe(true)
    expect(isRentLine({ ja: '住宅手当', en: 'Housing allowance' })).toBe(false)
    expect(isRentLine({ ja: '所得税' })).toBe(false)
  })

  it('reads old Bills expenses by name, but not petrol or food', () => {
    expect(kindFromName('Kyushu Electric')).toBe('electricity')
    expect(houseKindOf({ category: 'Bills', store: 'Saibu Gas' })).toBe('gas')
    expect(houseKindOf({ category: 'Transport', store: 'Gas station' })).toBeNull()
    expect(houseKindOf({ category: 'Food', store: 'Lawson' })).toBeNull()
    expect(houseKindOf({ category: 'Other', store: 'Rent' })).toBe('rent')
    expect(houseKindOf({ category: 'Other', store: 'Water bottle' })).toBeNull()
  })

  it('counts a bill in the month it was paid, as History does', () => {
    const paidInJanuary = { ...dec, date: noon('2027-01-08') }
    expect(houseItems({ expenses: [paidInJanuary] })[0].period).toBe('2027-01')
  })

  it('makes one list from payslips and expenses, leaving out food and India', () => {
    const items = houseItems({
      slips: [slip, { ...slip, id: 'b1', kind: 'bonus' }],
      expenses: [
        nov,
        { id: 'f1', category: 'Food', store: 'Lawson', amount: 500, country: 'JP', date: noon('2026-11-03') },
        { id: 'g1', category: 'Bills', store: 'Saibu Gas', amount: 4100, country: 'JP', date: noon('2026-11-20') },
        { id: 'i1', category: 'Bills', store: 'Electricity', amount: 900, country: 'IN', date: noon('2026-11-20') },
      ],
    })
    expect(items.map((i) => [i.kind, i.amount, i.period])).toEqual([
      ['rent', 15000, '2026-11'],
      ['electricity', 6000, '2026-11'],
      ['gas', 4100, '2026-11'],
    ])
  })
})

describe('months and the share of pay', () => {
  const items = houseItems({ slips: [slip], expenses: [nov, dec] })

  it('adds each month up by kind', () => {
    const [a, b] = houseMonths(items, { end: '2026-12', months: 2 })
    expect(a).toMatchObject({ period: '2026-11', rent: 15000, electricity: 6000, total: 21000 })
    expect(b).toMatchObject({ period: '2026-12', electricity: 8432, total: 8432 })
  })

  it('averages only the months that have something', () => {
    const s = houseSummary(items, { now: new Date(2027, 0, 5) })
    expect(s.lastMonth.total).toBe(8432)
    expect(s.average).toBe(Math.round((21000 + 8432) / 2))
    expect(s.monthsCounted).toBe(2)
  })

  it('compares the house with the take-home pay of the same months', () => {
    const share = shareOfPay(items, [slip], { end: '2026-12' })
    expect(share).toEqual({ share: 21000 / 200000, house: 21000, pay: 200000, months: 1 })
  })
})

describe('why a bill changed', () => {
  it('splits the change into days, usage and price that add up exactly', () => {
    const why = explainChange({ ...dec, amount: 8432 }, { ...nov, amount: 6000 })
    expect(why.change).toBe(2432)
    expect(why.days + why.usage + why.price).toBeCloseTo(2432, 6)
    expect(why.days).toBeLessThan(0) // one day fewer
    expect(why.usage).toBeGreaterThan(why.price) // mostly used more
    expect(why.price).toBeCloseTo(312 * (8432 / 312 - 6000 / 250), 6)
  })

  it('has only days and price when there is no usage', () => {
    const a = bill('n1', 'internet', 5000, '2026-10-01', '2026-10-31', null)
    const b = bill('n2', 'internet', 5500, '2026-11-01', '2026-11-30', null)
    const why = explainChange(b, a)
    expect(why.usage).toBeNull()
    expect(why.days + why.price).toBeCloseTo(500, 6)
  })

  it('finds the previous bill and the one a year before', () => {
    const lastYear = bill('e0', 'electricity', 7000, '2025-11-10', '2025-12-09', 280)
    const bills = billsOf(houseItems({ expenses: [dec, lastYear, nov] }), 'electricity')
    expect(bills.map((b) => b.id)).toEqual(['e0', 'e1', 'e2'])
    const s = billStats(bills[2], bills)
    expect(s.previous.id).toBe('e1')
    expect(s.lastYear.id).toBe('e0')
    expect(s.lastYearUsage).toBe(280)
    expect(s.perDay).toBeCloseTo(8432 / 30, 6)
  })
})

// A steady temperature for each day of a period.
const fill = (temps, from, to, t) => {
  for (let d = from; d <= to; d = addDays(d, 1)) temps[d] = t
  return temps
}

describe('the weather', () => {
  it('works out the mean and the heating and cooling it called for', () => {
    const temps = fill({}, '2026-12-01', '2026-12-10', 8)
    expect(periodWeather(temps, '2026-12-01', '2026-12-10')).toEqual({ mean: 8, heating: 100, cooling: 0, days: 10 })
    expect(periodWeather(temps, '2026-12-01', '2026-12-31')).toBeNull() // under 80% covered
  })

  it('fills a missing day from the same date last year when asked', () => {
    const temps = fill({}, '2026-01-01', '2026-01-10', 5)
    expect(periodWeather(temps, '2027-01-01', '2027-01-10')).toBeNull()
    expect(periodWeather(temps, '2027-01-01', '2027-01-10', { fillFromLastYear: true }).mean).toBe(5)
  })

  it('says it was colder when the heating need went up', () => {
    const why = explainChange(dec, nov)
    const lines = whySentences('electricity', why, { mean: 8, heating: 300, cooling: 0, days: 30 }, { mean: 13, heating: 155, cooling: 0, days: 31 }, 'kWh')
    expect(lines[0]).toMatch(/^You used \d+% more kWh each day/)
    expect(lines.at(-1)).toMatch(/colder.*Heating works harder/)
  })

  it('blames the home, not the weather, when the weather was the same', () => {
    const why = explainChange(dec, nov)
    const w = { mean: 12, heating: 180, cooling: 0, days: 30 }
    expect(whySentences('electricity', why, w, { ...w, days: 31, heating: 186 }).at(-1)).toMatch(/came from the home/)
  })

  it('says nothing about weather for water', () => {
    const why = explainChange(dec, nov)
    const lines = whySentences('water', why, { mean: 8, heating: 300, cooling: 0, days: 30 }, { mean: 20, heating: 0, cooling: 0, days: 31 })
    expect(lines.join(' ')).not.toMatch(/colder|weather/)
  })
})

describe('the next bill', () => {
  // Usage per day = 6 + 0.5 × heating-or-cooling per day, at ¥30 a kWh.
  const temps = {}
  fill(temps, '2026-01-01', '2026-01-31', 6)
  const months = [
    ['2026-09-01', '2026-09-30', 25],
    ['2026-10-01', '2026-10-31', 19],
    ['2026-11-01', '2026-11-30', 13],
    ['2026-12-01', '2026-12-31', 8],
  ]
  const bills = months.map(([from, to, t], i) => {
    fill(temps, from, to, t)
    const load = Math.max(0, 18 - t) + Math.max(0, t - 24)
    const days = Number(to.slice(8))
    const usage = (6 + 0.5 * load) * days
    return houseItems({ expenses: [bill(`m${i}`, 'electricity', usage * 30, from, to, usage)] })[0]
  })

  it('learns usage from the weather', () => {
    const fit = fitLine([
      { x: 1, y: 6.5 },
      { x: 0, y: 6 },
      { x: 5, y: 8.5 },
      { x: 10, y: 11 },
    ])
    expect(fit.a).toBeCloseTo(6, 6)
    expect(fit.b).toBeCloseTo(0.5, 6)
  })

  it('guesses January from last January’s weather', () => {
    const next = predictNext('electricity', bills, temps)
    expect(next).toMatchObject({ from: '2027-01-01', to: '2027-01-30', days: 30, basis: 'weather' })
    expect(next.amount).toBe(Math.round(12 * 30 * 30))
    expect(next.low).toBeLessThan(next.amount)
    expect(next.high).toBeGreaterThan(next.amount)
  })

  it('falls back to the last bill without weather', () => {
    const next = predictNext('electricity', bills, {})
    expect(next.basis).toBe('last bill')
    expect(next.amount).toBe(Math.round(11 * 30 * 30))
  })

  it('keeps internet flat', () => {
    const net = houseItems({ expenses: [bill('n', 'internet', 5280, '2026-12-01', '2026-12-31', null)] })
    expect(predictNext('internet', net, {})).toMatchObject({ amount: Math.round((5280 / 31) * 31), basis: 'last bill' })
  })
})

describe('saving a bill', () => {
  const read = { kind: 'electricity', company: 'Sample Electric', amount: 8432, from: '2026-11-10', to: '2026-12-09', days: 30, usage: 312, unit: 'kWh', lastYearUsage: null, dueDate: '2026-12-26', period: '2026-12' }

  it('saves a new bill as a Bills expense with its usage', () => {
    const { ops, joined } = billSaveOps(read, { expenses: [], paymentMethod: 'Card', date: noon('2026-12-23') })
    expect(joined).toBeNull()
    expect(ops).toHaveLength(1)
    expect(ops[0]).toMatchObject({ op: 'set', name: 'expenses', data: { amount: 8432, category: 'Bills', country: 'JP', paymentMethod: 'Card', store: 'Sample Electric' } })
    expect(ops[0].data.utility).toMatchObject({ kind: 'electricity', usage: 312, days: 30 })
  })

  it('joins the payment already logged instead of counting it twice', () => {
    const paid = { id: 'p1', category: 'Bills', country: 'JP', amount: 8432, store: '', date: noon('2026-12-20') }
    const { ops, joined, how } = billSaveOps(read, { expenses: [paid] })
    expect([joined.id, how]).toEqual(['p1', 'exact'])
    expect(ops).toEqual([
      { op: 'update', name: 'expenses', id: 'p1', data: { utility: expect.any(Object), store: 'Sample Electric', note: billNote(read) } },
    ])
  })

  it('sets a monthly payment logged with a guessed amount to the real one', () => {
    const auto = { id: 'r1', category: 'Bills', country: 'JP', amount: 8000, store: '', note: 'Electricity', date: noon('2026-12-26') }
    const gas = { id: 'g1', category: 'Bills', country: 'JP', amount: 8432, store: 'Sample Gas', date: noon('2026-12-25') }
    expect(findBillMatch([gas, auto], read)).toEqual({ expense: auto, how: 'near' })
    const { ops } = billSaveOps(read, { expenses: [gas, auto] })
    expect(ops).toEqual([{ op: 'update', name: 'expenses', id: 'r1', data: { utility: expect.any(Object), amount: 8432, store: 'Sample Electric' } }])
  })

  it('saves a new payment when told the one found is a different one', () => {
    const auto = { id: 'r1', category: 'Bills', country: 'JP', amount: 8000, note: 'Electricity', date: noon('2026-12-26') }
    const { ops, how } = billSaveOps(read, { expenses: [auto], separate: true, paymentMethod: 'Card', date: noon('2026-12-26') })
    expect(how).toBeNull()
    expect(ops[0]).toMatchObject({ op: 'set', data: { amount: 8432, note: 'Electricity bill, 10 Nov – 9 Dec, 312 kWh' } })
  })

  it('never joins a payment for another kind of bill, even of the same amount', () => {
    const gas = { id: 'g1', category: 'Bills', country: 'JP', amount: 8432, store: 'Sample Gas', date: noon('2026-12-26') }
    expect(findBillMatch([gas], read)).toBeNull()
  })

  it('moves a matching payment filed under Other into Bills', () => {
    const other = { id: 'o1', category: 'Other', country: 'JP', amount: 8432, store: 'KYUDEN', note: 'from MUFG', date: noon('2026-12-26') }
    expect(billSaveOps(read, { expenses: [other] }).ops[0].data).toMatchObject({ category: 'Bills' })
  })

  it('does not join food of the same amount, or a payment months away', () => {
    expect(findBillMatch([{ id: 'f', category: 'Food', amount: 8432, date: noon('2026-12-20') }], read)).toBeNull()
    expect(findBillMatch([{ id: 'o', category: 'Bills', amount: 8432, date: noon('2026-08-20') }], read)).toBeNull()
  })

  it('updates the same bill when it is uploaded again', () => {
    const { ops } = billSaveOps({ ...read, amount: 8430 }, { expenses: [dec] })
    expect(ops[0]).toMatchObject({ op: 'update', id: 'e2', data: { amount: 8430 } })
  })

  it('writes a History note with the dates and usage', () => {
    expect(billNote(read)).toBe('Electricity bill, 10 Nov – 9 Dec, 312 kWh')
    expect(billNote({ kind: 'internet' })).toBe('Internet bill')
  })
})

describe('bills to pay', () => {
  it('lists the ones due in the next month, soonest first', () => {
    const items = houseItems({
      expenses: [
        bill('a', 'gas', 4000, '2026-11-01', '2026-11-30', 20, { dueDate: '2027-01-10' }),
        bill('b', 'electricity', 8000, '2026-11-10', '2026-12-09', 300, { dueDate: '2026-12-26' }),
        bill('c', 'electricity', 7000, '2026-10-10', '2026-11-09', 280, { dueDate: '2026-11-26' }),
      ],
    })
    expect(dueSoon(items, '2026-12-23').map((i) => i.id)).toEqual(['b', 'a'])
  })
})

describe('editing a saved bill', () => {
  const saved = { ...dec, note: 'Electricity bill, 10 Nov – 9 Dec, 312 kWh', paymentMethod: 'Card' }

  it('opens with the bill, the card and the day it is in History', () => {
    const d = billDraftOf(saved)
    expect(d.bill).toMatchObject({ kind: 'electricity', amount: 8432, from: '2026-11-10', to: '2026-12-09', usage: 312, unit: 'kWh' })
    expect([d.paymentMethod, d.date]).toEqual(['Card', '2026-12-09'])
  })

  it('changes the payment itself, so History follows', () => {
    const { bill } = billDraftOf(saved)
    const ops = billEditOps(saved, { ...bill, amount: 8500, usage: 315 }, { paymentMethod: 'Cash', date: noon('2026-12-20') })
    expect(ops).toHaveLength(1)
    expect(ops[0]).toMatchObject({ op: 'update', name: 'expenses', id: 'e2', data: { amount: 8500, paymentMethod: 'Cash', note: 'Electricity bill, 10 Nov – 9 Dec, 315 kWh' } })
  })

  it('keeps your own note, and changes a shared household split too', () => {
    const shared = { ...saved, note: 'Paid at the konbini', groupEntryId: 'grp1' }
    const ops = billEditOps(shared, billDraftOf(shared).bill, { paymentMethod: 'Cash', date: noon('2026-12-20') })
    expect(ops[0].data.note).toBeUndefined()
    expect(ops[1]).toMatchObject({ op: 'update', name: 'groupExpenses', id: 'grp1', data: { amount: 8432 } })
  })
})
