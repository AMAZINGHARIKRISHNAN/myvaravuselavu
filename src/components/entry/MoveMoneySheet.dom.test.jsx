// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, fireEvent } from '@testing-library/react'
import { renderPage, SETTINGS } from '../../test/harness'

// An empty date used to close the sheet with a success toast; the write then
// failed inside the upload ("Invalid time value") and sat as "Not saved".

const save = vi.fn(() => ({ ids: ['a', 'b'], done: Promise.resolve({ ok: true }) }))

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, app: {} }))
vi.mock('../../hooks/useQueuedSave', () => ({ useQueuedSave: () => save }))
vi.mock('../../hooks/useSettings', () => ({
  useSettings: () => ({ settings: SETTINGS, save: vi.fn(), loading: false }),
}))
vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u1' }, loading: false }),
  AuthProvider: ({ children }) => children,
}))

const { default: MoveMoneySheet } = await import('./MoveMoneySheet')

beforeEach(() => vi.clearAllMocks())

const pick = () => {
  const [from, to] = screen.getAllByRole('combobox')
  fireEvent.change(from, { target: { value: 'account:MUFJ' } })
  fireEvent.change(to, { target: { value: 'cash:JP' } })
}
const dateInput = () => document.querySelector('input[type="date"]')
const moveButton = () => screen.getByRole('button', { name: /Move it/ })

describe('MoveMoneySheet: the date', () => {
  it('will not save without a date, and says why', () => {
    const onClose = vi.fn()
    renderPage(<MoveMoneySheet initial={{ amount: 5000 }} onClose={onClose} />)
    pick()
    fireEvent.change(dateInput(), { target: { value: '' } })

    expect(screen.getByText('Pick the date it moved.')).toBeInTheDocument()
    expect(moveButton()).toBeDisabled()
    fireEvent.click(moveButton())
    expect(save).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('saves a real Date when one is picked', () => {
    const onClose = vi.fn()
    renderPage(<MoveMoneySheet initial={{ amount: 5000 }} onClose={onClose} />)
    pick()
    fireEvent.change(dateInput(), { target: { value: '2026-08-09' } })
    fireEvent.click(moveButton())

    expect(save).toHaveBeenCalledTimes(1)
    const [op] = save.mock.calls[0][0]
    expect(op.name).toBe('withdrawals')
    expect(op.data.date).toBeInstanceOf(Date)
    expect(Number.isNaN(op.data.date.getTime())).toBe(false)
    expect(onClose).toHaveBeenCalled()
  })
})
