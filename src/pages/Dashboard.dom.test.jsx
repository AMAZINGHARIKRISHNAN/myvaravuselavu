// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { screen, fireEvent, within } from '@testing-library/react'
import { renderPage, SETTINGS, emptyCollection, balancesFixture } from '../test/harness'

// Home as a whole: the month headline, the spending stats and the controls
// around them, rendered against a small month of real-looking records.

const now = new Date()
const thisMonth = (day, hour = 12) => new Date(now.getFullYear(), now.getMonth(), day, hour)
const lastMonth = (day) => new Date(now.getFullYear(), now.getMonth() - 1, day, 12)

const RECORDS = {
  expenses: [
    { id: 'e1', amount: 3000, category: 'Food', paymentMethod: 'Cash', store: 'Lawson', date: thisMonth(1) },
    { id: 'e2', amount: 1200, category: 'Transport', paymentMethod: 'Pasmo', date: thisMonth(1, 9) },
    // Rupees: shown beside the yen, never inside it.
    { id: 'e3', amount: 900, category: 'Food', paymentMethod: 'UPI', country: 'IN', date: thisMonth(1) },
    { id: 'e4', amount: 2000, category: 'Food', paymentMethod: 'Cash', date: lastMonth(1) },
  ],
  income: [{ id: 'i1', amount: 300000, source: 'Salary', date: thisMonth(1) }],
  transfers: [{ id: 't1', amountSent: 50000, date: thisMonth(1) }],
}

vi.mock('../lib/firebase', () => ({ db: {}, auth: {}, app: {} }))
vi.mock('../hooks/useCollection', () => ({
  useCollection: (name, { dateRange } = {}) => {
    const all = RECORDS[name] || []
    const data = dateRange ? all.filter((r) => r.date >= dateRange.start && r.date <= dateRange.end) : all
    return { ...emptyCollection(), data }
  },
}))
vi.mock('../hooks/useCollectionWriters', () => ({ useCollectionWriters: () => emptyCollection() }))
vi.mock('../hooks/useSettings', () => ({
  useSettings: () => ({ settings: { ...SETTINGS, salaryDate: 25 }, save: vi.fn(), loading: false }),
}))
vi.mock('../hooks/useRecurring', () => ({ useRecurring: () => ({ ...emptyCollection(), save: vi.fn() }) }))
vi.mock('../hooks/useAccountBalances', () => ({ useAccountBalances: () => balancesFixture() }))
vi.mock('../hooks/useBatchOps', () => ({ useBatchOps: () => vi.fn(async () => []) }))
vi.mock('../hooks/useLiveRate', () => ({ useLiveRate: () => ({ rate: 0.55, loading: false }) }))
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u1' }, loading: false }),
  AuthProvider: ({ children }) => children,
}))

const { default: Dashboard } = await import('./Dashboard')

describe('Home', () => {
  it('leads with the month and what was kept', () => {
    renderPage(<Dashboard />)
    const hero = screen.getByRole('region', { name: /summary/ })
    expect(within(hero).getByText('Net saved this month')).toBeInTheDocument()
    // ¥300,000 − ¥4,200 spent − ¥50,000 sent. The ₹900 is not in it.
    expect(within(hero).getByText('Income')).toBeInTheDocument()
    expect(within(hero).getByText('+ ₹900.00')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: /Of income:/ })).toBeInTheDocument()
  })

  it('shows spending stats and where the money went, yen only', () => {
    renderPage(<Dashboard />)
    const spending = screen.getByRole('region', { name: 'Spending' })
    expect(within(spending).getByText('Daily average')).toBeInTheDocument()
    expect(within(spending).getByText('Entries')).toBeInTheDocument()
    expect(within(spending).getByText('2')).toBeInTheDocument() // two yen expenses
    const categories = screen.getByRole('region', { name: 'Where it went' })
    expect(within(categories).getByText('Food')).toBeInTheDocument()
    expect(within(categories).getByText('Transport')).toBeInTheDocument()
  })

  it('offers one add button and no assistant', () => {
    renderPage(<Dashboard />)
    expect(screen.getByRole('button', { name: 'Add expense' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /ask/i })).not.toBeInTheDocument()
  })

  it('moves between months with the arrows, and back again', () => {
    renderPage(<Dashboard />)
    expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Reset month view' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }))
    expect(screen.getByText(/^Net saved in /)).toBeInTheDocument()
    // Logging belongs to today's month.
    expect(screen.queryByRole('button', { name: 'Add expense' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Reset month view' }))
    expect(screen.getByText('Net saved this month')).toBeInTheDocument()
  })
})
