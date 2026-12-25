// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, within } from '@testing-library/react'
import { renderPage, SETTINGS } from '../test/harness'
import Profit from './Profit'

const { queueOps, records, toast } = vi.hoisted(() => ({ queueOps: vi.fn(), records: {}, toast: vi.fn() }))
vi.mock('../lib/firestore', () => ({ queueOps }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }))
vi.mock('../context/ToastContext', () => ({ useToast: () => ({ toast }), ToastProvider: ({ children }) => children }))
vi.mock('../hooks/useCollection', () => ({
  useCollection: (name) => ({ data: records[name] || [], loading: false, add: vi.fn(), update: vi.fn(), remove: vi.fn() }),
}))
vi.mock('../hooks/useSettings', () => ({ useSettings: () => ({ settings: SETTINGS, loading: false, save: vi.fn() }) }))

const promised = {
  id: 'w1', label: 'Deposit back', kind: 'deposit', received: 30000, cost: 0,
  date: new Date(2026, 10, 2), account: null, status: 'pending', note: '', incomeId: null,
}

beforeEach(() => {
  vi.clearAllMocks()
  Object.keys(records).forEach((key) => delete records[key])
  // The server never answers: the sheet must still close.
  queueOps.mockImplementation((uid, ops) => ({ ids: ops.map((o, i) => o.id ?? `id${i}`), done: new Promise(() => {}) }))
})

describe('Profit', () => {
  it('marking a promised windfall received into an account books its income in the same commit', () => {
    records.windfalls = [promised]
    renderPage(<Profit />)
    fireEvent.click(screen.getAllByRole('button', { name: /Deposit back/ }).find((b) => !b.getAttribute('aria-label')))
    fireEvent.click(screen.getByLabelText(/Promised, but hasn't arrived yet/))
    const picker = screen.getByLabelText('Landed in')
    // Yen places only — a yen gain can't land in a rupee account.
    expect(within(picker).getAllByRole('option').map((o) => o.value)).toEqual(['', 'Cash', 'MUFJ'])
    fireEvent.change(picker, { target: { value: 'MUFJ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(queueOps).toHaveBeenCalledTimes(1)
    const ops = queueOps.mock.calls[0][1]
    expect(ops.map((o) => [o.op, o.name])).toEqual([['set', 'income'], ['update', 'windfalls']])
    expect(ops[0].data).toMatchObject({ amount: 30000, account: 'MUFJ', country: 'JP' })
    expect(ops[1].data(['inc'])).toMatchObject({ status: 'received', account: 'MUFJ', incomeId: 'inc' })
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument()
  })

  it('the loss picker offers yen places only', () => {
    renderPage(<Profit />)
    fireEvent.click(screen.getAllByRole('button', { name: /Add/ })[1])
    const picker = screen.getByLabelText('Came out of')
    expect(within(picker).getAllByRole('option').map((o) => o.value)).toEqual(['', 'Cash', 'MUFJ'])
  })
})
