// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'

const { save, toast } = vi.hoisted(() => ({
  // The server never answers — the form must not wait for it.
  save: vi.fn(() => ({ ids: ['r1'], done: new Promise(() => {}) })),
  toast: vi.fn(),
}))
const ACCOUNTS = [
  { id: 'a1', label: 'MUFJ', country: 'JP' },
  { id: 'a2', label: 'ICICI', country: 'IN' },
]
vi.mock('../../hooks/useQueuedSave', () => ({ useQueuedSave: () => save }))
vi.mock('../../hooks/useSettings', () => ({ useSettings: () => ({ settings: { accounts: ACCOUNTS } }) }))
vi.mock('../../context/ToastContext', () => ({ useToast: () => ({ toast }) }))

const { default: RecurringForm } = await import('./RecurringForm')

const fill = (label, amount) => {
  fireEvent.change(screen.getByLabelText(/^Label/), { target: { value: label } })
  fireEvent.change(screen.getByLabelText(/^Amount/), { target: { value: amount } })
}
const submit = () => fireEvent.submit(document.querySelector('form'))
const written = () => save.mock.calls[0][0][0]

beforeEach(() => vi.clearAllMocks())

describe('a recurring item says where its money goes', () => {
  // Recurring income named no account, so every month it posted moved nothing.
  it('stores the account income lands in, and its currency', () => {
    const onClose = vi.fn()
    render(<RecurringForm onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: 'income' }))
    fill('Rent from flat', '25000')
    fireEvent.change(screen.getByLabelText('Lands in'), { target: { value: 'ICICI' } })
    expect(screen.getByLabelText('Amount (INR)')).toBeInTheDocument()
    submit()
    expect(written()).toMatchObject({ op: 'set', name: 'recurring' })
    expect(written().data).toMatchObject({ kind: 'income', amount: 25000, account: 'ICICI', country: 'IN' })
    // Closed at once, with the server still silent.
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('stores the yen account a remittance leaves', () => {
    render(<RecurringForm onClose={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'transfer' }))
    fill('Home', '50000')
    const from = screen.getByLabelText(/From account/)
    // A remittance sends yen, so a rupee account is not offered.
    expect([...from.options].map((o) => o.value)).toEqual(['', 'MUFJ'])
    fireEvent.change(from, { target: { value: 'MUFJ' } })
    submit()
    expect(written().data).toMatchObject({ kind: 'transfer', fromAccount: 'MUFJ' })
  })

  it('updates an existing item in place', () => {
    render(<RecurringForm onClose={vi.fn()} initial={{ id: 'r7', kind: 'expense', label: 'Gym', amount: 8000, paymentMethod: 'MUFJ' }} />)
    submit()
    expect(written()).toMatchObject({ op: 'update', name: 'recurring', id: 'r7' })
  })
})

describe('what a recurring item refuses', () => {
  // It reposts itself every month, so a bad amount is a bad record forever.
  it.each(['0', '-3000', ''])('refuses an amount of "%s"', (value) => {
    render(<RecurringForm onClose={vi.fn()} />)
    fill('Rent', value)
    submit()
    expect(save).not.toHaveBeenCalled()
    expect(screen.getByText(/above zero/)).toBeInTheDocument()
  })
})
