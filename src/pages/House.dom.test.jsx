// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'
import { renderPage, SETTINGS } from '../test/harness'
import ToastContainer from '../components/layout/ToastContainer'
import House from './House'

const { queueOps, records, settings } = vi.hoisted(() => ({ queueOps: vi.fn(), records: {}, settings: {} }))
vi.mock('../lib/firebase', () => ({ db: {}, auth: {}, app: {} }))
vi.mock('../lib/firestore', () => ({ queueOps }))
vi.mock('../hooks/useCollection', () => ({
  useCollection: (name) => ({ data: records[name] || [], loading: false, add: vi.fn(), update: vi.fn(), remove: vi.fn() }),
}))
vi.mock('../hooks/useSettings', () => ({ useSettings: () => ({ settings, loading: false, save: vi.fn() }) }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }))

// Made-up figures only.
const now = new Date()
const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
const slip = {
  id: 'pay',
  source: 'Salary',
  amount: 200000,
  date: now,
  payslip: {
    period: thisMonth,
    deductions: [{ ja: '社宅使用料', en: 'Company housing rent', amount: 18000 }],
    payments: [{ ja: '基本給', en: 'Basic pay', amount: 230000 }],
    totals: { net: 200000 },
  },
}

beforeEach(() => {
  vi.clearAllMocks()
  Object.keys(records).forEach((k) => delete records[k])
  Object.keys(settings).forEach((k) => delete settings[k])
  Object.assign(settings, SETTINGS)
  queueOps.mockImplementation(() => ({ ids: ['x'], done: new Promise(() => {}) }))
})

const show = () =>
  renderPage(
    <>
      <House />
      <ToastContainer />
    </>
  )

describe('the house page', () => {
  it('says what to do when there is nothing yet', () => {
    show()
    expect(screen.getByText('No house costs yet')).toBeInTheDocument()
  })

  it('counts rent from the payslip and leaves food out', () => {
    records.income = [slip]
    records.expenses = [{ id: 'f', category: 'Food', store: 'Sample Mart', amount: 99999, country: 'JP', date: now }]
    show()
    expect(screen.getByText('What the house costs')).toBeInTheDocument()
    expect(screen.getByText('Taken from your payslip', { exact: false })).toBeInTheDocument()
    expect(screen.getAllByText('¥18,000').length).toBeGreaterThan(0)
    expect(screen.queryByText('¥99,999')).not.toBeInTheDocument()
    expect(screen.getByText(/The house takes/)).toHaveTextContent('9%')
  })

  it('saves a bill typed in by hand as a Bills expense with its usage', () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: /type a bill in/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Gas' }))
    fireEvent.change(screen.getByLabelText(/Amount/), { target: { value: '4,321' } })
    fireEvent.change(screen.getByLabelText(/Used from/), { target: { value: '2026-11-10' } })
    fireEvent.change(screen.getByLabelText(/Used to/), { target: { value: '2026-12-09' } })
    fireEvent.change(screen.getByLabelText(/Used \(m³\)/), { target: { value: '18.5' } })
    expect(screen.getByText('30 days')).toBeInTheDocument()
    // No due date was given, so the day it was paid is asked, not assumed.
    expect(screen.getByText(/When did you pay it\?/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /save gas bill/i })).toBeDisabled()
    fireEvent.change(screen.getByLabelText(/Paid on/), { target: { value: '2026-12-20' } })
    expect(screen.getByText('20 December 2026')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /save gas bill/i }))
    expect(queueOps).toHaveBeenCalledTimes(1)
    const [, ops] = queueOps.mock.calls[0]
    expect(ops[0]).toMatchObject({
      op: 'set',
      name: 'expenses',
      data: { amount: 4321, category: 'Bills', country: 'JP', utility: { kind: 'gas', days: 30, usage: 18.5, period: '2026-12' } },
    })
    expect(screen.getByText(/Gas bill saved · in History on 20 Dec/)).toBeInTheDocument()
  })

  it('lists every bill with its day in History, and edits the day it was paid', () => {
    records.expenses = [
      {
        id: 'oct',
        category: 'Bills',
        country: 'JP',
        amount: 6100,
        store: 'Sample Electric',
        note: 'Electricity bill, 10 Sept – 9 Oct, 250 kWh',
        paymentMethod: 'Cash',
        date: new Date(2026, 11, 24, 12),
        utility: { kind: 'electricity', from: '2026-09-10', to: '2026-10-09', days: 30, usage: 250, unit: 'kWh', period: '2026-10' },
      },
    ]
    show()
    expect(screen.getByText(/In History on 24 Dec 2026/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /edit the electricity bill, 10 sep\w* – 9 oct/i }))
    expect(screen.getByText('Edit the bill')).toBeInTheDocument()
    expect(screen.getByLabelText(/Paid on/)).toHaveValue('2026-12-24')
    fireEvent.change(screen.getByLabelText(/Paid on/), { target: { value: '2026-10-28' } })
    fireEvent.click(screen.getByRole('button', { name: /save electricity bill/i }))
    const [, ops] = queueOps.mock.calls[0]
    expect(ops).toHaveLength(1)
    expect(ops[0]).toMatchObject({ op: 'update', name: 'expenses', id: 'oct', data: { amount: 6100, paymentMethod: 'Cash', category: 'Bills' } })
    expect(ops[0].data.date.getMonth()).toBe(9) // October: it now shows in History in October
    expect(screen.getByText(/bill updated · in History on 28 Oct 2026/)).toBeInTheDocument()
  })

  it('deletes a bill and its payment, with Undo', () => {
    records.expenses = [
      { id: 'g', category: 'Bills', country: 'JP', amount: 4000, store: 'Sample Gas', paymentMethod: 'Cash', date: new Date(2026, 11, 1, 12), utility: { kind: 'gas', from: '2026-10-10', to: '2026-11-09', days: 31, usage: 20, unit: 'm³' } },
    ]
    show()
    fireEvent.click(screen.getByRole('button', { name: /edit the gas bill/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete this bill' }))
    fireEvent.click(screen.getByRole('button', { name: /yes, delete the bill and its payment/i }))
    expect(queueOps.mock.calls[0][1]).toEqual([{ op: 'delete', name: 'expenses', id: 'g' }])
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(queueOps.mock.calls[1][1][0]).toMatchObject({ op: 'set', name: 'expenses', id: 'g', data: { amount: 4000, store: 'Sample Gas' } })
  })

  it('updates the payment already in History instead of adding a second one', () => {
    // A monthly payment logged automatically, with a guessed amount.
    records.expenses = [{ id: 'auto', category: 'Bills', country: 'JP', amount: 8000, store: '', note: 'Electricity', paymentMethod: 'Cash', date: new Date(2026, 11, 26, 12) }]
    show()
    fireEvent.click(screen.getByRole('button', { name: /type a bill in/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Electricity' }))
    fireEvent.change(screen.getByLabelText(/Amount/), { target: { value: '8432' } })
    fireEvent.change(screen.getByLabelText(/Due date/), { target: { value: '2026-12-26' } })
    expect(screen.getByText(/Updates the ¥8,000 Electricity payment in History on 26 Dec to ¥8,432/)).toBeInTheDocument()
    expect(screen.queryByLabelText(/Paid with/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /save electricity bill/i }))
    const [, ops] = queueOps.mock.calls[0]
    expect(ops).toEqual([{ op: 'update', name: 'expenses', id: 'auto', data: expect.objectContaining({ amount: 8432 }) }])
    expect(screen.getByText(/added to the payment in History/)).toBeInTheDocument()
  })

  it('can be told the payment found is a different one', () => {
    records.expenses = [{ id: 'auto', category: 'Bills', country: 'JP', amount: 8000, note: 'Electricity', paymentMethod: 'Cash', date: new Date(2026, 11, 26, 12) }]
    show()
    fireEvent.click(screen.getByRole('button', { name: /type a bill in/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Electricity' }))
    fireEvent.change(screen.getByLabelText(/Amount/), { target: { value: '8432' } })
    fireEvent.change(screen.getByLabelText(/Due date/), { target: { value: '2026-12-26' } })
    fireEvent.click(screen.getByRole('button', { name: /that is a different payment/i }))
    expect(screen.getByLabelText(/Paid with/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /save electricity bill/i }))
    expect(queueOps.mock.calls[0][1][0]).toMatchObject({ op: 'set', data: { amount: 8432, category: 'Bills' } })
  })

  it('will not save a bill without its kind', () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: /type a bill in/i }))
    expect(screen.getByRole('button', { name: /pick the kind of bill/i })).toBeDisabled()
  })
})
