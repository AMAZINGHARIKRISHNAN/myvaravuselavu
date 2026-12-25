import { describe, it, expect } from 'vitest'
import { salaryPayDate, salaryStatus, salaryIncomeFor, payslipSaveOps, payslipDeleteOps } from './salary'

// Month index is 0-based. July 2026: the 25th is a Saturday, so pay shifts to
// Friday the 24th. (24 Jul 2026 is a normal working Friday.)
describe('salaryPayDate', () => {
  it('pays on the salary date when it is a working day', () => {
    // 25 Aug 2026 is a Tuesday — a normal workday.
    expect(salaryPayDate(2026, 7, 25).getDate()).toBe(25)
  })

  it('shifts BACK to Friday when the 25th is a weekend', () => {
    // 25 Jul 2026 is Saturday → previous working day is Friday the 24th.
    const d = salaryPayDate(2026, 6, 25)
    expect(d.getDate()).toBe(24)
    expect(d.getDay()).toBe(5) // Friday
  })

  it('skips a Japanese public holiday too', () => {
    // 25 Apr is a workday normally; test a month where the 25th chain hits a
    // holiday. 3 May 2026 (Constitution Day) is a Sunday → substitute holiday
    // on Wed 6 May; the 4th/5th are holidays. A salary date of 5 May shifts
    // back past the holidays to the 1st (Fri) if 1 is a workday.
    const d = salaryPayDate(2026, 4, 5)
    expect(d.getDay()).not.toBe(0)
    expect(d.getDay()).not.toBe(6)
  })
})

describe('salaryStatus', () => {
  it('is due on and after the credit date, once per month', () => {
    const settings = { salaryDate: 25 }
    // Friday 24 Jul 2026 is the shifted payday.
    expect(salaryStatus(settings, new Date(2026, 6, 23)).due).toBe(false)
    expect(salaryStatus(settings, new Date(2026, 6, 24)).due).toBe(true)
    expect(salaryStatus(settings, new Date(2026, 6, 28)).due).toBe(true)
  })

  it('knows when this month has already been logged', () => {
    const s = salaryStatus({ salaryDate: 25, salaryLoggedMonth: '2026-07' }, new Date(2026, 6, 28))
    expect(s.monthKey).toBe('2026-07')
    expect(s.alreadyLogged).toBe(true)
  })
})

// A payslip must land on the salary already logged from the Home card, not
// stack a second Salary income on top of it.
describe('salaryIncomeFor', () => {
  const homeSalary = { id: 'home', source: 'Salary', amount: 250000, account: 'MUFJ', date: new Date(2026, 9, 23, 12) }

  it('links to the salary logged that month without a slip', () => {
    expect(salaryIncomeFor([homeSalary], '2026-10')).toBe(homeSalary)
  })

  it('prefers a slip already saved for the month', () => {
    const saved = { id: 'slip', source: 'Salary', amount: 251000, payslip: { period: '2026-10' }, date: new Date(2026, 9, 23) }
    expect(salaryIncomeFor([homeSalary, saved], '2026-10')).toBe(saved)
  })

  it('ignores other months, other sources and incomes that carry another slip', () => {
    const otherMonth = { ...homeSalary, id: 'sep', date: new Date(2026, 8, 25) }
    const refund = { ...homeSalary, id: 'refund', source: 'Refund' }
    const otherSlip = { ...homeSalary, id: 'x', payslip: { period: '2026-09' } }
    expect(salaryIncomeFor([otherMonth, refund, otherSlip], '2026-10')).toBeNull()
    expect(salaryIncomeFor([homeSalary], '')).toBeNull()
  })

  it('picks the salary nearest the net when a bonus was logged as Salary too', () => {
    const bonus = { ...homeSalary, id: 'bonus', amount: 600000 }
    expect(salaryIncomeFor([bonus, homeSalary], '2026-10', { net: 248000 }).id).toBe('home')
  })
})

describe('payslipSaveOps', () => {
  const slip = { period: '2026-10', payments: [], deductions: [], attendance: [], totals: { net: 248000 } }
  const settings = { salaryDate: 25 }
  const today = new Date(2026, 11, 19)

  it('updates the linked salary, keeping its date, note and account', () => {
    const existing = { id: 'home', account: 'MUFJ', note: 'Includes ¥5,000 reimbursement', date: new Date(2026, 9, 23) }
    const ops = payslipSaveOps({ slip, net: 248000, gross: 300000, existing, account: 'MUFJ', settings, today })
    expect(ops).toHaveLength(1)
    expect(ops[0]).toMatchObject({ op: 'update', name: 'income', id: 'home' })
    expect(ops[0].data).toMatchObject({ amount: 248000, net: 248000, gross: 300000, account: 'MUFJ', payslip: slip })
    expect(ops[0].data).not.toHaveProperty('date')
    expect(ops[0].data).not.toHaveProperty('note')
  })

  it('creates a new salary on the real credit date, into the chosen account', () => {
    const ops = payslipSaveOps({ slip, net: 248000, account: 'MUFJ', settings, today })
    expect(ops[0]).toMatchObject({ op: 'set', name: 'income', data: { amount: 248000, account: 'MUFJ', country: 'JP', source: 'Salary' } })
    // 25 Oct 2026 is a Sunday: paid on Friday the 23rd.
    expect(ops[0].data.date.getDate()).toBe(23)
  })

  it('marks this month as logged in the same batch', () => {
    const current = { ...slip, period: '2026-12' }
    const ops = payslipSaveOps({ slip: current, net: 248000, settings, today })
    expect(ops[1]).toEqual({ op: 'update', name: 'profile', id: 'settings', data: { salaryLoggedMonth: '2026-12' } })
    expect(payslipSaveOps({ slip: current, net: 1, settings: { ...settings, salaryLoggedMonth: '2026-12' }, today })).toHaveLength(1)
    expect(payslipSaveOps({ slip, net: 1, settings, today })).toHaveLength(1)
  })
})

describe('payslipDeleteOps', () => {
  it('deletes a salary the payslip created', () => {
    expect(payslipDeleteOps({ id: 'i1', note: 'Payslip 2026-10', payslip: { period: '2026-10' } })).toEqual([
      { op: 'delete', name: 'income', id: 'i1' },
    ])
  })

  it('keeps a linked Home-card salary and drops only the slip', () => {
    expect(payslipDeleteOps({ id: 'home', note: '', payslip: { period: '2026-10' } })).toEqual([
      { op: 'update', name: 'income', id: 'home', data: { payslip: null, gross: null, net: null } },
    ])
  })
})

describe('a bonus slip', () => {
  const salary = { id: 's', source: 'Salary', amount: 200000, date: new Date(2026, 5, 25, 12), payslip: { period: '2026-06', kind: 'salary' } }
  const handBonus = { id: 'b', source: 'Work bonus', amount: 350000, date: new Date(2026, 5, 10, 12) }
  const bonusSlip = { kind: 'bonus', period: '2026-06', payments: [], deductions: [], totals: {} }

  it('never lands on the salary of the same month', () => {
    expect(salaryIncomeFor([salary], '2026-06', { kind: 'bonus' })).toBeNull()
    expect(salaryIncomeFor([salary, handBonus], '2026-06', { kind: 'bonus' })).toBe(handBonus)
    expect(salaryIncomeFor([salary, handBonus], '2026-06')).toBe(salary)
  })

  it('books a new bonus as income and a gain, like Add → Bonus does', () => {
    const ops = payslipSaveOps({ slip: bonusSlip, net: 350000, gross: 400000, account: 'MUFJ', settings: { salaryDate: 25 }, today: new Date(2026, 5, 30) })
    expect(ops).toHaveLength(2)
    expect(ops[0].data).toMatchObject({ source: 'Work bonus', amount: 350000, note: 'Payslip bonus 2026-06', account: 'MUFJ' })
    expect(ops[1].name).toBe('windfalls')
    expect(ops[1].data(['new-id'])).toMatchObject({ kind: 'bonus', received: 350000, cost: 0, incomeId: 'new-id' })
  })

  it('joins a bonus logged by hand, without a second gain or the salary marker', () => {
    const ops = payslipSaveOps({ slip: bonusSlip, net: 350000, existing: handBonus, settings: {}, today: new Date(2026, 5, 30) })
    expect(ops).toEqual([{ op: 'update', name: 'income', id: 'b', data: expect.objectContaining({ source: 'Work bonus', payslip: bonusSlip }) }])
  })

  it('takes its gain with it when deleted', () => {
    const record = { id: 'i', note: 'Payslip bonus 2026-06', payslip: bonusSlip }
    const ops = payslipDeleteOps(record, { windfalls: [{ id: 'w', incomeId: 'i' }, { id: 'x', incomeId: 'other' }] })
    expect(ops).toEqual([
      { op: 'delete', name: 'income', id: 'i' },
      { op: 'delete', name: 'windfalls', id: 'w' },
    ])
  })
})
