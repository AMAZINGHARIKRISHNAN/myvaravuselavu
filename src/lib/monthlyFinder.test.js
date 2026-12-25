import { describe, it, expect } from 'vitest'
import { asRecurring, findMonthlyPayments } from './monthlyFinder'
import { pendingOccurrences } from './recurringDue'

const today = new Date(2026, 11, 20, 18)
const paid = (month, day, more) => ({ id: `${month}-${day}-${Math.random()}`, amount: 990, store: 'Netflix', paymentMethod: 'MUFG', category: 'Bills', date: new Date(2026, month - 1, day, 12), ...more })
const three = (more) => [paid(10, 12, more), paid(11, 12, more), paid(12, 12, more)]
const find = (expenses, opts) => findMonthlyPayments(expenses, { today, ...opts })

describe('findMonthlyPayments', () => {
  it('finds the same shop and amount three months running', () => {
    const found = find(three())
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ label: 'Netflix', amount: 990, day: 12, times: 3, country: 'JP', paymentMethod: 'MUFG' })
  })

  it('wants three of them, close to a month apart, and recent', () => {
    expect(find(three().slice(1))).toEqual([])
    expect(find([paid(10, 12), paid(11, 12), paid(11, 28), paid(12, 12)])).toEqual([]) // twice in a month
    expect(find([paid(8, 12), paid(10, 12), paid(12, 12)])).toEqual([]) // every second month
    expect(find([paid(7, 12), paid(8, 12), paid(9, 12)])).toEqual([]) // stopped
  })

  it('keeps amounts, cards and currencies apart', () => {
    expect(find([paid(10, 12), paid(11, 12), paid(12, 12, { amount: 1190 })])).toEqual([])
    expect(find([paid(10, 12), paid(11, 12), paid(12, 12, { paymentMethod: 'PayPay' })])).toEqual([])
    expect(find(three({ country: 'IN', paymentMethod: 'UPI' }))[0].country).toBe('IN')
  })

  it('uses the note when there is no shop, and nothing when there is neither', () => {
    expect(find(three({ store: '', note: 'Rent' }))[0].label).toBe('Rent')
    expect(find(three({ store: '', note: '' }))).toEqual([])
  })

  it('takes a slipping date as one day, and month ends as the last day', () => {
    expect(find([paid(10, 27), paid(11, 27), paid(12, 18)])).toEqual([]) // too early to be the same bill
    expect(find([paid(9, 27), paid(10, 27), paid(11, 29)])[0].day).toBe(27)
    expect(find([paid(9, 30), paid(10, 31), paid(11, 30)])[0].day).toBe(31)
  })

  it('leaves out what is already monthly, fares, and what you said no to', () => {
    const [{ key }] = find(three())
    expect(find(three(), { dismissed: [key] })).toEqual([])
    expect(find(three(), { recurring: [{ kind: 'expense', label: 'NETFLIX ', amount: 790, active: false }] })).toEqual([])
    expect(find(three(), { recurring: [{ kind: 'expense', label: 'Films', amount: 990, paymentMethod: 'MUFG' }] })).toEqual([])
    expect(find(three({ commuteTripId: 't' }))).toEqual([])
    expect(find(three({ category: 'Transport' }))).toEqual([])
    expect(find(three().map((e, i) => ({ ...e, id: `rec-x-${i}` })))).toEqual([])
  })

  it('becomes a monthly item that waits for the next month', () => {
    const item = { id: 'r', ...asRecurring(find(three())[0]) }
    expect(item).toMatchObject({ kind: 'expense', autoPost: false, active: true, lastGeneratedMonth: '2026-12', dayOfMonth: 12 })
    expect(pendingOccurrences(item, today)).toEqual([])
    expect(pendingOccurrences(item, new Date(2027, 0, 12)).map((o) => o.monthKey)).toEqual(['2027-01'])
  })
})
