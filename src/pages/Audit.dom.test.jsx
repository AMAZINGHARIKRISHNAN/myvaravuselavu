// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'
import { renderPage, SETTINGS, emptyCollection } from '../test/harness'

const { queueOps, records } = vi.hoisted(() => ({ queueOps: vi.fn(), records: {} }))

vi.mock('../lib/firebase', () => ({ db: {}, auth: {}, app: {} }))
vi.mock('../lib/firestore', () => ({ queueOps }))
vi.mock('../hooks/useCollection', () => ({ useCollection: (name) => ({ ...emptyCollection(), data: records[name] || [] }) }))
vi.mock('../hooks/useSettings', () => ({ useSettings: () => ({ settings: SETTINGS, save: vi.fn(), loading: false }) }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }))

const { default: Audit } = await import('./Audit')

const tickBill = (label, amount) => {
  fireEvent.click(screen.getByRole('button', { name: `Tick ${label}` }))
  const inputs = screen.getAllByPlaceholderText('¥')
  fireEvent.change(inputs[inputs.length - 1], { target: { value: String(amount) } })
}

beforeEach(() => {
  vi.clearAllMocks()
  Object.keys(records).forEach((k) => delete records[k])
  queueOps.mockImplementation((uid, ops) => ({ ids: ops.map((_, i) => `x${i}`), done: new Promise(() => {}) }))
})

// The first render pays for transforming the page; under full-suite load
// that alone can pass the default 5s.
describe('Month-end audit', { timeout: 20000 }, () => {
  it('logs every ticked bill in one commit', () => {
    renderPage(<Audit />)
    tickBill('Rent', 65000)
    tickBill('Water', 2400)
    fireEvent.click(screen.getByRole('button', { name: /log 2 bills/i }))
    expect(queueOps).toHaveBeenCalledTimes(1)
    const ops = queueOps.mock.calls[0][1]
    expect(ops.map((o) => o.data.store)).toEqual(['Rent', 'Water'])
    expect(ops.every((o) => o.data.paymentMethod === 'MUFJ' && o.data.category === 'Bills')).toBe(true)
    // Unticked straight away, so a second tap can't post them twice.
    expect(screen.queryByRole('button', { name: /log 2 bills/i })).not.toBeInTheDocument()
  })

  it('says so when the bills could not be saved, and keeps them ticked', () => {
    queueOps.mockImplementationOnce(() => {
      throw new Error('Too many changes to save at once')
    })
    renderPage(<Audit />)
    tickBill('Rent', 65000)
    fireEvent.click(screen.getByRole('button', { name: /log 1 bill/i }))
    expect(screen.getByRole('alert')).toHaveTextContent(/too many changes/i)
    expect(screen.getByRole('button', { name: /log 1 bill/i })).toBeInTheDocument()
  })

  it('closes the month under one id with no balances and no settings write', () => {
    renderPage(<Audit />)
    fireEvent.click(screen.getByRole('button', { name: /close & record/i }))
    expect(queueOps).toHaveBeenCalledTimes(1)
    const [op] = queueOps.mock.calls[0][1]
    expect(op).toMatchObject({ op: 'set', name: 'monthAudits' })
    expect(op.id).toMatch(/^audit-\d{4}-\d{2}$/)
    expect(op.data).not.toHaveProperty('balances')
  })

  it('shows a bill already in History and does not tick it again', () => {
    // Last month closed with electricity ticked; this month it was uploaded on House.
    records.monthAudits = [{ id: 'a', monthKey: '2000-01', billKeys: ['electricity'] }]
    records.expenses = [{ id: 'e', category: 'Bills', country: 'JP', amount: 8432, store: 'Sample Electric', date: new Date(), utility: { kind: 'electricity' } }]
    renderPage(<Audit />)
    expect(screen.getAllByText(/Already in History: ¥8,432 Sample Electric/).length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'Tick Electricity' })).toBeInTheDocument()
  })
})
