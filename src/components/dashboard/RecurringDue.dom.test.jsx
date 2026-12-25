// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'

const { queueOps, toast, update, fetchRate, state } = vi.hoisted(() => ({
  queueOps: vi.fn(() => ({ ids: [], done: new Promise(() => {}) })),
  toast: vi.fn(),
  update: vi.fn(async () => {}),
  fetchRate: vi.fn(),
  state: { items: [] },
}))
vi.mock('../../lib/firestore', () => ({ queueOps }))
vi.mock('../../lib/exchangeRate', () => ({ fetchLiveJpyInrRate: fetchRate }))
vi.mock('../../hooks/useRecurring', () => ({ useRecurring: () => ({ data: state.items, update }) }))
vi.mock('../../hooks/useSettings', () => ({
  useSettings: () => ({ settings: { accounts: [{ label: 'MUFJ', country: 'JP' }, { label: 'ICICI', country: 'IN' }] } }),
}))
vi.mock('../../hooks/useToday', () => ({ useToday: () => new Date(2026, 11, 26) }))
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }))
vi.mock('../../context/ToastContext', () => ({ useToast: () => ({ toast }) }))

const { default: RecurringDue } = await import('./RecurringDue')

const rent = { id: 'rent', kind: 'expense', label: 'Rent', amount: 80000, dayOfMonth: 25, active: true, paymentMethod: 'MUFJ', lastGeneratedMonth: '2026-11' }

beforeEach(() => {
  vi.clearAllMocks()
  state.items = []
})

describe('RecurringDue', () => {
  it('shows a rupee item in rupees', () => {
    state.items = [{ ...rent, id: 'sip', label: 'SIP', amount: 5000, paymentMethod: 'ICICI' }]
    render(<RecurringDue />)
    expect(screen.getByText(/₹5,000/)).toBeInTheDocument()
  })

  // Two quick taps used to post the month twice.
  it('posts a month once however fast Add is tapped, under a fixed id', async () => {
    state.items = [rent]
    render(<RecurringDue />)
    const add = screen.getByRole('button', { name: 'Add' })
    await act(async () => {
      fireEvent.click(add)
      fireEvent.click(add)
    })
    expect(queueOps).toHaveBeenCalledTimes(1)
    const ops = queueOps.mock.calls[0][1]
    expect(ops.map((o) => o.id)).toEqual(['rec-rent-2026-12', 'rent'])
    expect(ops[1].data).toEqual({ lastGeneratedMonth: '2026-12' })
  })

  it('offers a missed month first, oldest first', () => {
    state.items = [{ ...rent, lastGeneratedMonth: '2026-10' }]
    render(<RecurringDue />)
    expect(screen.getByText(/missed 25 Nov/)).toBeInTheDocument()
    expect(screen.getByText(/1 more after this/)).toBeInTheDocument()
  })

  // A transfer saved with rate 0 looked like money that vanished.
  it('does not post a transfer when the rate cannot be fetched', async () => {
    fetchRate.mockRejectedValue(new Error('offline'))
    state.items = [{ ...rent, id: 'home', kind: 'transfer', label: 'Home', amount: 50000 }]
    render(<RecurringDue />)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    })
    expect(queueOps).not.toHaveBeenCalled()
    expect(toast).toHaveBeenCalledWith(expect.stringMatching(/rate/))
  })

  it('posts every missed month of an auto item in one commit', async () => {
    state.items = [{ ...rent, autoPost: true, lastGeneratedMonth: '2026-09' }]
    await act(async () => {
      render(<RecurringDue />)
    })
    expect(queueOps).toHaveBeenCalledTimes(1)
    expect(queueOps.mock.calls[0][1].map((o) => o.id)).toEqual([
      'rec-rent-2026-10',
      'rec-rent-2026-11',
      'rec-rent-2026-12',
      'rent',
    ])
  })
})
