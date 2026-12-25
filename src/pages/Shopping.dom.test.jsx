// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'
import { renderPage, SETTINGS } from '../test/harness'
import Shopping from './Shopping'

const { queueOps, records, toast } = vi.hoisted(() => ({ queueOps: vi.fn(), records: {}, toast: vi.fn() }))
vi.mock('../lib/firestore', () => ({ queueOps }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }))
vi.mock('../context/ToastContext', () => ({ useToast: () => ({ toast }), ToastProvider: ({ children }) => children }))
vi.mock('../hooks/useCollection', () => ({
  useCollection: (name) => ({ data: records[name] || [], loading: false, add: vi.fn(), update: vi.fn(), remove: vi.fn() }),
}))
vi.mock('../hooks/useSettings', () => ({ useSettings: () => ({ settings: SETTINGS, loading: false, save: vi.fn() }) }))

const lamp = {
  id: 'o1', store: 'Temu', item: 'Desk lamp', total: 3000, points: 0, cashPaid: 3000,
  paymentMethod: 'MUFJ', date: new Date(), status: 'ordered', expenseId: 'e1',
}

beforeEach(() => {
  vi.clearAllMocks()
  Object.keys(records).forEach((key) => delete records[key])
  records.onlineOrders = [lamp]
  records.expenses = [{ id: 'e1', amount: 3000 }]
  // The server never answers: every sheet must still close.
  queueOps.mockImplementation((uid, ops) => ({ ids: ops.map((o, i) => o.id ?? `id${i}`), done: new Promise(() => {}) }))
})

describe('Shopping returns', () => {
  it('saves "they told me to keep it", and a cash refund lands in cash on hand', () => {
    renderPage(<Shopping />)
    fireEvent.click(screen.getByRole('button', { name: 'Record return' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cash' }))
    fireEvent.click(screen.getByLabelText(/They told me to keep the item/))
    fireEvent.click(screen.getByLabelText(/Money is already back/))
    fireEvent.click(screen.getByRole('button', { name: 'Save return' }))
    expect(queueOps).toHaveBeenCalledTimes(1)
    const [income, order] = queueOps.mock.calls[0][1]
    // cash.js counts only income whose account is 'Cash'.
    expect(income).toMatchObject({ op: 'set', name: 'income', data: { amount: 3000, account: 'Cash', country: 'JP' } })
    expect(order.data(['inc'])).toMatchObject({ status: 'returned', keptItem: true, refundTo: 'Cash', refundIncomeId: 'inc' })
    expect(screen.queryByRole('button', { name: 'Save return' })).not.toBeInTheDocument()
  })

  it('an order edit and its expense mirror change in one commit', () => {
    renderPage(<Shopping />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit order' })[0])
    fireEvent.change(screen.getByLabelText(/Total price/), { target: { value: '3500' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save order' }))
    expect(queueOps).toHaveBeenCalledTimes(1)
    const ops = queueOps.mock.calls[0][1]
    expect(ops.map((o) => [o.op, o.name, o.id])).toEqual([
      ['update', 'onlineOrders', 'o1'],
      ['update', 'expenses', 'e1'],
    ])
    expect(ops[1].data).toMatchObject({ amount: 3500 })
  })
})
