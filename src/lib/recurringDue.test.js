import { describe, it, expect } from 'vitest'
import {
  dueDay,
  dateForDay,
  isDue,
  lastDayOfMonth,
  pendingOccurrences,
  postOps,
  recurringCountry,
  recurringRecord,
  resumeMark,
} from './recurringDue'

// The Docomo bill: ¥3,126 taken on the 31st of every month.
const docomo = { active: true, dayOfMonth: 31, lastGeneratedMonth: null }

describe('dueDay', () => {
  it('is the day itself when the month is long enough', () => {
    expect(dueDay(31, new Date(2026, 6, 1))).toBe(31) // July
    expect(dueDay(15, new Date(2026, 1, 1))).toBe(15) // February
  })

  it('falls back to month end in a short month', () => {
    expect(dueDay(31, new Date(2026, 3, 1))).toBe(30) // April
    expect(dueDay(31, new Date(2026, 1, 1))).toBe(28) // February 2026
    expect(dueDay(30, new Date(2026, 1, 1))).toBe(28)
  })

  it('handles a leap February', () => {
    expect(lastDayOfMonth(new Date(2028, 1, 1))).toBe(29)
    expect(dueDay(31, new Date(2028, 1, 1))).toBe(29)
  })

  it('clamps nonsense to a real day', () => {
    expect(dueDay(0, new Date(2026, 6, 1))).toBe(1)
    expect(dueDay(undefined, new Date(2026, 6, 1))).toBe(1)
  })
})

describe('dateForDay', () => {
  it('dates the record the day the money actually moves', () => {
    expect(dateForDay(31, new Date(2026, 6, 15))).toEqual(new Date(2026, 6, 31))
    expect(dateForDay(31, new Date(2026, 1, 15))).toEqual(new Date(2026, 1, 28))
  })
})

describe('isDue', () => {
  it('is not due before the day arrives', () => {
    expect(isDue(docomo, new Date(2026, 6, 30), '2026-07')).toBe(false)
  })

  // The old rule fired on the 28th of every month for a day-31 bill — three
  // days early in July, and the balance was wrong until the money left.
  it('waits for the real 31st in a 31-day month', () => {
    expect(isDue(docomo, new Date(2026, 6, 28), '2026-07')).toBe(false)
    expect(isDue(docomo, new Date(2026, 6, 31), '2026-07')).toBe(true)
  })

  it('still fires in months that have no 31st', () => {
    expect(isDue(docomo, new Date(2026, 3, 30), '2026-04')).toBe(true) // April
    expect(isDue(docomo, new Date(2026, 1, 28), '2026-02')).toBe(true) // February
  })

  it('never posts the same month twice', () => {
    expect(isDue({ ...docomo, lastGeneratedMonth: '2026-07' }, new Date(2026, 6, 31), '2026-07')).toBe(false)
  })

  it('ignores paused items', () => {
    expect(isDue({ ...docomo, active: false }, new Date(2026, 6, 31), '2026-07')).toBe(false)
  })

  it('stays due after the day passes, so a missed month is still caught', () => {
    expect(isDue({ ...docomo, dayOfMonth: 5 }, new Date(2026, 6, 20), '2026-07')).toBe(true)
  })
})

describe('pendingOccurrences', () => {
  const rent = { id: 'rent', active: true, dayOfMonth: 25, lastGeneratedMonth: '2026-09' }

  // A day-31 bill used to post only if the app was opened between the 31st
  // and the 1st; any month it wasn't was lost for good.
  it('catches up the months missed since the last one posted, oldest first', () => {
    const got = pendingOccurrences(rent, new Date(2026, 11, 26))
    expect(got.map((o) => o.monthKey)).toEqual(['2026-10', '2026-11', '2026-12'])
    expect(got[0].date).toEqual(new Date(2026, 9, 25))
  })

  it('leaves this month alone until its day arrives', () => {
    const got = pendingOccurrences(rent, new Date(2026, 11, 10))
    expect(got.map((o) => o.monthKey)).toEqual(['2026-10', '2026-11'])
  })

  it('caps a long gap at the most recent months', () => {
    const got = pendingOccurrences({ ...rent, lastGeneratedMonth: '2025-01' }, new Date(2026, 11, 26))
    expect(got.map((o) => o.monthKey)).toEqual(['2026-10', '2026-11', '2026-12'])
  })

  it('never reaches back before the month the item was created', () => {
    const fresh = { ...rent, lastGeneratedMonth: null, createdAt: new Date(2026, 10, 3) }
    expect(pendingOccurrences(fresh, new Date(2026, 11, 26)).map((o) => o.monthKey)).toEqual(['2026-11', '2026-12'])
  })

  it('looks at this month only for an old item with no history', () => {
    const old = { ...rent, lastGeneratedMonth: null }
    expect(pendingOccurrences(old, new Date(2026, 11, 26)).map((o) => o.monthKey)).toEqual(['2026-12'])
  })

  it('has nothing once this month is posted, or while paused', () => {
    expect(pendingOccurrences({ ...rent, lastGeneratedMonth: '2026-12' }, new Date(2026, 11, 26))).toEqual([])
    expect(pendingOccurrences({ ...rent, active: false }, new Date(2026, 11, 26))).toEqual([])
  })
})

describe('resumeMark', () => {
  // Resuming in December after pausing in August must not post Sep–Nov.
  it('marks last month as done so the paused months are not posted', () => {
    expect(resumeMark({ lastGeneratedMonth: '2026-08' }, new Date(2026, 11, 19))).toBe('2026-11')
    expect(resumeMark({}, new Date(2026, 0, 5))).toBe('2025-12')
  })

  it('keeps a month already posted this month', () => {
    expect(resumeMark({ lastGeneratedMonth: '2026-12' }, new Date(2026, 11, 19))).toBe('2026-12')
  })
})

describe('recurringCountry', () => {
  const accounts = [{ label: 'SMBC', country: 'JP' }, { label: 'ICICI', country: 'IN' }]

  it('reads an income item from the account it lands in', () => {
    expect(recurringCountry({ kind: 'income', account: 'ICICI' }, accounts)).toBe('IN')
    expect(recurringCountry({ kind: 'income', account: 'Cash', country: 'IN' }, accounts)).toBe('IN')
  })

  it('reads an expense from its method, and a transfer is yen sent', () => {
    expect(recurringCountry({ kind: 'expense', paymentMethod: 'UPI' }, accounts)).toBe('IN')
    expect(recurringCountry({ kind: 'expense', paymentMethod: 'ICICI' }, accounts)).toBe('IN')
    expect(recurringCountry({ kind: 'expense', paymentMethod: 'SMBC' }, accounts)).toBe('JP')
    expect(recurringCountry({ kind: 'transfer', amount: 50000 }, accounts)).toBe('JP')
  })
})

describe('postOps', () => {
  const months = [
    { monthKey: '2026-11', date: new Date(2026, 10, 25) },
    { monthKey: '2026-12', date: new Date(2026, 11, 25) },
  ]

  // Fixed ids per month: a second tab or phone posting the same month writes
  // the same document instead of a duplicate.
  it('gives each month a fixed id and marks the last month posted', () => {
    const ops = postOps({ id: 'r1', kind: 'expense', amount: 80000, label: 'Rent', paymentMethod: 'SMBC' }, months)
    expect(ops.map((o) => o.id)).toEqual(['rec-r1-2026-11', 'rec-r1-2026-12', 'r1'])
    expect(ops[0]).toMatchObject({ op: 'set', name: 'expenses', data: { amount: 80000, date: months[0].date } })
    expect(ops[2]).toEqual({ op: 'update', name: 'recurring', id: 'r1', data: { lastGeneratedMonth: '2026-12' } })
  })

  it('posts nothing for a transfer when the rate could not be fetched', () => {
    const send = { id: 't1', kind: 'transfer', amount: 50000, label: 'Home' }
    expect(postOps(send, months, { rate: 0 })).toEqual([])
    expect(postOps(send, months, { rate: null })).toEqual([])
    const ops = postOps(send, months.slice(1), { rate: 0.57 })
    expect(ops[0].data).toMatchObject({ amountSent: 50000, amountReceived: 28500, exchangeRate: 0.57 })
  })

  it('carries the account into posted income and transfers', () => {
    const accounts = [{ label: 'ICICI', country: 'IN' }]
    const income = recurringRecord({ kind: 'income', amount: 9000, label: 'Rent in', account: 'ICICI' }, months[0].date, { accounts })
    expect(income.data).toMatchObject({ account: 'ICICI', country: 'IN' })
    const send = recurringRecord({ kind: 'transfer', amount: 1000, label: 'Home', fromAccount: 'SMBC' }, months[0].date, { rate: 0.5 })
    expect(send.data.fromAccount).toBe('SMBC')
  })
})
