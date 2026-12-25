// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, fireEvent } from '@testing-library/react'
import { renderPage, SETTINGS } from '../../test/harness'

const save = vi.fn(() => ({ ids: ['t1'], done: Promise.resolve({ ok: true }) }))

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, app: {} }))
vi.mock('../../hooks/useQueuedSave', () => ({ useQueuedSave: () => save }))
vi.mock('../../hooks/useSettings', () => ({
  useSettings: () => ({ settings: SETTINGS, save: vi.fn(), loading: false }),
}))
vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u1' }, loading: false }),
  AuthProvider: ({ children }) => children,
}))

const { default: TransferForm } = await import('./TransferForm')

beforeEach(() => vi.clearAllMocks())

const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const submit = () => fireEvent.submit(document.querySelector('form'))

describe('TransferForm', () => {
  it('refuses a negative amount', () => {
    renderPage(<TransferForm onClose={vi.fn()} />)
    type(/Amount sent/, '-50000')
    type(/Amount received/, '27000')
    submit()
    expect(save).not.toHaveBeenCalled()
    expect(screen.getByText(/amount sent — more than zero/)).toBeInTheDocument()
  })

  it('refuses an empty date', () => {
    renderPage(<TransferForm onClose={vi.fn()} />)
    type(/Amount sent/, '50000')
    type(/Amount received/, '27000')
    fireEvent.change(document.querySelector('input[type="datetime-local"]'), { target: { value: '' } })
    submit()
    expect(save).not.toHaveBeenCalled()
    expect(screen.getByText('Pick the date it was sent.')).toBeInTheDocument()
  })

  // amountSent is in the FROM account's currency, and the record says so.
  it('labels and stores an India → Japan transfer in the right currencies', () => {
    renderPage(<TransferForm onClose={vi.fn()} />)
    const [from, to] = screen.getAllByRole('combobox')
    fireEvent.change(from, { target: { value: 'ICICI' } })
    fireEvent.change(to, { target: { value: 'MUFJ' } })
    expect(screen.getByLabelText(/Amount sent \(₹\)/)).toBeInTheDocument()
    expect(screen.getByLabelText(/Amount received \(¥\)/)).toBeInTheDocument()
    type(/Amount sent/, '30000')
    type(/Amount received/, '52000')
    submit()

    expect(save).toHaveBeenCalledTimes(1)
    const [op] = save.mock.calls[0][0]
    expect(op.data).toMatchObject({
      amountSent: 30000,
      amountReceived: 52000,
      fromAccount: 'ICICI',
      toAccount: 'MUFJ',
      fromCountry: 'IN',
      toCountry: 'JP',
    })
  })

  it('a remittance to family is yen to India', () => {
    renderPage(<TransferForm onClose={vi.fn()} />)
    type(/Amount sent/, '100000')
    type(/Amount received/, '55000')
    submit()
    const [op] = save.mock.calls[0][0]
    expect(op.data).toMatchObject({ fromCountry: 'JP', toCountry: 'IN', exchangeRate: 0.55 })
  })
})
