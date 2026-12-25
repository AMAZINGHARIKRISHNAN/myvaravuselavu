// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'

const { save, toast, state } = vi.hoisted(() => ({
  save: vi.fn(() => ({ ids: ['i1'], done: new Promise(() => {}) })),
  toast: vi.fn(),
  state: { settings: null },
}))
vi.mock('../../hooks/useQueuedSave', () => ({ useQueuedSave: () => save }))
vi.mock('../../hooks/useSettings', () => ({ useSettings: () => ({ settings: state.settings }) }))
vi.mock('../../context/ToastContext', () => ({ useToast: () => ({ toast }) }))

const { default: IncomeForm } = await import('./IncomeForm')

const ACCOUNTS = [
  { id: 'a2', label: 'ICICI', country: 'IN' },
  { id: 'a1', label: 'MUFJ', country: 'JP' },
]
const amountBox = () => screen.getByLabelText(/Amount/)
const submit = () => fireEvent.submit(document.querySelector('form'))

beforeEach(() => {
  vi.clearAllMocks()
  state.settings = { accounts: ACCOUNTS }
})

describe('income lands in an account', () => {
  // Settings arrive a moment after the form opens. The default account was
  // read once, from that empty first render, so new income saved with no
  // account and moved no balance.
  it('picks the yen account once settings have loaded', () => {
    state.settings = null
    const { rerender } = render(<IncomeForm onClose={vi.fn()} />)
    state.settings = { accounts: ACCOUNTS }
    rerender(<IncomeForm onClose={vi.fn()} />)
    fireEvent.change(amountBox(), { target: { value: '300000' } })
    submit()
    expect(save.mock.calls[0][0][0].data).toMatchObject({ amount: 300000, account: 'MUFJ', country: 'JP' })
  })

  it('reads rupees, and says so, when an Indian account is picked', () => {
    render(<IncomeForm onClose={vi.fn()} />)
    fireEvent.change(screen.getByLabelText(/Deposited to/), { target: { value: 'ICICI' } })
    expect(screen.getByLabelText('Amount (INR)')).toBeInTheDocument()
    fireEvent.change(amountBox(), { target: { value: '5000' } })
    submit()
    expect(save.mock.calls[0][0][0].data).toMatchObject({ account: 'ICICI', country: 'IN' })
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('₹'))
  })
})

describe('what income refuses', () => {
  it.each(['0', '-500'])('refuses an amount of %s', (value) => {
    render(<IncomeForm onClose={vi.fn()} />)
    fireEvent.change(amountBox(), { target: { value } })
    submit()
    expect(save).not.toHaveBeenCalled()
    expect(screen.getByText(/above zero/)).toBeInTheDocument()
  })

  it('refuses a cleared date instead of saving an invalid one', () => {
    render(<IncomeForm onClose={vi.fn()} />)
    fireEvent.change(amountBox(), { target: { value: '1000' } })
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '' } })
    submit()
    expect(save).not.toHaveBeenCalled()
    expect(screen.getByText(/Pick the date/)).toBeInTheDocument()
  })

  // Editing a typo in the note kept nothing of the original time.
  it('keeps an edited record at its original time when the day is unchanged', () => {
    const when = new Date(2026, 9, 25, 9, 40)
    render(<IncomeForm onClose={vi.fn()} initial={{ id: 'i9', amount: 300000, source: 'Salary', account: 'MUFJ', date: when }} />)
    submit()
    expect(save.mock.calls[0][0][0]).toMatchObject({ op: 'update', id: 'i9' })
    expect(save.mock.calls[0][0][0].data.date).toEqual(when)
  })
})
