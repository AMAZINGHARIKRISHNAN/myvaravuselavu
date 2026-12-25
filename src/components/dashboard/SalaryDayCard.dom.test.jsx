// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

// Payday, with no signal. The marker that hides this card used to be written
// only after the server confirmed the salary, so offline the card stayed up, a
// second tap booked the salary twice, and a relaunch showed it again.
//
// The real useQueuedSave runs here; only the write layer below it is faked.
const { queueOps, toast, save, claims, items } = vi.hoisted(() => ({
  queueOps: vi.fn(),
  toast: vi.fn(),
  save: vi.fn(),
  claims: [],
  items: [],
}))
vi.mock('../../lib/firestore', () => ({ queueOps }))
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }))
vi.mock('../../context/ToastContext', () => ({ useToast: () => ({ toast }) }))
vi.mock('../../hooks/useSettings', () => ({
  useSettings: () => ({
    settings: { salaryDate: 25, salaryAmount: 300000, accounts: [{ id: 'a1', label: 'MUFJ', country: 'JP' }] },
    save,
  }),
}))
vi.mock('../../hooks/useCollection', () => ({
  useCollection: (name) => ({
    data: name === 'commuteClaims' ? claims : name === 'officeReimbursements' ? items : [],
    loading: false,
  }),
}))

const { default: SalaryDayCard } = await import('./SalaryDayCard')

const neverConfirmed = () => ({ ids: ['sal'], done: new Promise(() => {}) })
const show = () =>
  render(
    <MemoryRouter>
      <SalaryDayCard />
    </MemoryRouter>
  )

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 7, 26, 12)) // the day after a Tuesday 25th
  queueOps.mockImplementation(neverConfirmed)
  save.mockResolvedValue()
  claims.splice(0, claims.length, { id: 'c1', name: 'July commute', status: 'approved', approvedAmount: 6000 })
  items.splice(0, items.length)
})
afterEach(() => vi.useRealTimers())

describe('logging the salary offline', () => {
  it('writes the salary, its claims and the "logged" marker in ONE commit', () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Log salary' }))

    expect(queueOps).toHaveBeenCalledTimes(1)
    const ops = queueOps.mock.calls[0][1]
    expect(ops.map((o) => o.name)).toEqual(['income', 'commuteClaims', 'profile'])
    expect(ops[0].data).toMatchObject({ amount: 300000, source: 'Salary', account: 'MUFJ', country: 'JP' })
    expect(ops[1].data(['sal'])).toMatchObject({ status: 'paid', receivedVia: 'salary', salaryIncomeId: 'sal' })
    expect(ops[2]).toEqual({ op: 'update', name: 'profile', id: 'settings', data: { salaryLoggedMonth: '2026-08' } })
    // Nothing waits on a separate settings write that could be lost.
    expect(save).not.toHaveBeenCalled()
  })

  it('books the salary once however fast the taps come', () => {
    show()
    const button = screen.getByRole('button', { name: 'Log salary' })
    fireEvent.click(button)
    fireEvent.click(button)
    fireEvent.click(screen.getByRole('button', { name: /Saving/ }))
    expect(queueOps).toHaveBeenCalledTimes(1)
  })

  it('says so when the save cannot even be queued, and can be tried again', () => {
    queueOps.mockImplementationOnce(() => {
      throw new Error('Too many changes')
    })
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Log salary' }))
    expect(screen.getByText(/Too many changes/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Log salary' }))
    expect(queueOps).toHaveBeenCalledTimes(2)
  })
})

// Office costs you paid for and got back inside the salary are your own money
// returning, not pay: booked as a credit, the same as a separately paid report.
describe('a claim with office costs inside the salary', () => {
  it('keeps the fronted cost out of income and credits it to the account', () => {
    claims.splice(0, claims.length, { id: 'c1', name: 'July', status: 'approved', approvedAmount: 8000 })
    items.push({ id: 'it1', claimId: 'c1', item: 'Toner', amount: 5000, status: 'applied' })
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Log salary' }))

    const ops = queueOps.mock.calls[0][1]
    expect(ops.map((o) => o.name)).toEqual(['income', 'accountEntries', 'officeReimbursements', 'commuteClaims', 'profile'])
    expect(ops[0].data.amount).toBe(300000 - 5000)
    expect(ops[1].data).toMatchObject({ direction: 'credit', account: 'MUFJ', amount: 5000, claimId: 'c1' })
    expect(ops[2]).toMatchObject({ id: 'it1', data: { status: 'received' } })
    expect(ops[3].data(['sal', 'ae1'])).toMatchObject({ salaryIncomeId: 'sal', repaidEntryId: 'ae1', shortfallExpenseId: null })
  })
})
