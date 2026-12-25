// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, within } from '@testing-library/react'
import { renderPage, SETTINGS } from '../test/harness'
import Reimbursements from './Reimbursements'

const { queueOps, records, toast } = vi.hoisted(() => ({ queueOps: vi.fn(), records: {}, toast: vi.fn() }))
vi.mock('../lib/firestore', () => ({ queueOps }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }))
vi.mock('../context/ToastContext', () => ({ useToast: () => ({ toast }), ToastProvider: ({ children }) => children }))
vi.mock('../hooks/useCollection', () => ({
  useCollection: (name) => ({ data: records[name] || [], loading: false, add: vi.fn(), update: vi.fn(), remove: vi.fn() }),
}))
vi.mock('../hooks/useSettings', () => ({ useSettings: () => ({ settings: SETTINGS, loading: false, save: vi.fn() }) }))

const paper = { id: 'o1', item: 'Printer paper', amount: 5000, claimAmount: 5000, purpose: 'office', paidWith: 'Cash', date: new Date(), claimId: 'c1', status: 'applied' }
const approved = { id: 'c1', name: 'July report', status: 'approved', claimedAmount: 5000, requestedAmount: 5000, approvedAmount: 5000, date: new Date() }

// Firestore applies a write to the phone's copy at once — the report is gone
// from the live list before anything else happens, and the server may never
// answer at all.
const applyLocally = (uid, ops) => {
  for (const o of ops) {
    if (o.op === 'delete' && records[o.name]) records[o.name] = records[o.name].filter((r) => r.id !== o.id)
  }
  return { ids: ops.map((o, i) => o.id ?? `id${i}`), done: new Promise(() => {}) }
}

const openReport = () => {
  fireEvent.click(screen.getByRole('button', { name: /^Reports/ }))
  fireEvent.click(screen.getByRole('button', { name: /July report/ }))
}

beforeEach(() => {
  vi.clearAllMocks()
  Object.keys(records).forEach((key) => delete records[key])
  records.officeReimbursements = [paper]
  records.commuteClaims = [approved]
  queueOps.mockImplementation(applyLocally)
})

describe('Reimbursements', () => {
  it('deleting a report closes it instead of crashing on the report that just vanished', () => {
    renderPage(<Reimbursements />)
    openReport()
    fireEvent.click(screen.getByRole('button', { name: 'Delete this report' }))
    fireEvent.click(screen.getByRole('button', { name: /Tap again — delete this report/ }))
    expect(queueOps).toHaveBeenCalledTimes(1)
    expect(queueOps.mock.calls[0][1].at(-1)).toEqual({ op: 'delete', name: 'commuteClaims', id: 'c1' })
    expect(screen.queryByRole('button', { name: /delete this report/i })).not.toBeInTheDocument()
  })

  it('a report removed from elsewhere while open does not take the page down', () => {
    const { rerender } = renderPage(<Reimbursements />)
    openReport()
    records.commuteClaims = []
    rerender(<Reimbursements />)
    fireEvent.click(screen.getByRole('button', { name: /^To claim/ }))
    expect(screen.queryByRole('button', { name: /delete this report/i })).not.toBeInTheDocument()
  })

  it('only offers yen places for the payout, and books an office line’s repayment as money returning, not income', () => {
    renderPage(<Reimbursements />)
    openReport()
    const picker = screen.getByLabelText('Into which account')
    const options = within(picker).getAllByRole('option').map((o) => o.textContent)
    expect(options).toEqual(['Cash', 'MUFJ'])
    expect(picker).toHaveValue('MUFJ')
    fireEvent.click(screen.getByRole('button', { name: /Money received/ }))
    const ops = queueOps.mock.calls[0][1]
    const made = ops.filter((o) => o.op === 'set').map((o) => o.name)
    expect(made).toEqual(['accountEntries'])
    expect(ops[0].data).toMatchObject({ direction: 'credit', account: 'MUFJ', amount: 5000 })
    expect(screen.queryByRole('button', { name: /Money received/ })).not.toBeInTheDocument()
  })

  it('deleting an expense line waits out an undo window before writing', () => {
    records.commuteClaims = []
    records.officeReimbursements = [{ ...paper, claimId: null, status: 'open' }]
    renderPage(<Reimbursements />)
    fireEvent.click(screen.getByRole('button', { name: /Printer paper/ }))
    fireEvent.click(screen.getByRole('button', { name: /Delete this expense/ }))
    expect(toast).toHaveBeenCalledWith('Expense deleted', expect.objectContaining({ actionLabel: 'Undo' }))
    expect(screen.queryByText('Printer paper')).not.toBeInTheDocument()
    expect(queueOps).not.toHaveBeenCalled()
    act(() => toast.mock.calls.at(-1)[1].onExpire())
    expect(queueOps.mock.calls[0][1]).toEqual([{ op: 'delete', name: 'officeReimbursements', id: 'o1' }])
  })
})
