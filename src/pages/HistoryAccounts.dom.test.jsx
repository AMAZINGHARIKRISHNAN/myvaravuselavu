// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, within } from '@testing-library/react'
import { renderPage, emptyCollection } from '../test/harness'
import { withinRange } from '../lib/dateRanges'

// History, one account at a time. Made-up figures only.

const { data, settings } = vi.hoisted(() => ({ data: {}, settings: {} }))

vi.mock('../lib/firebase', () => ({ db: {}, auth: {}, app: {} }))
vi.mock('../lib/firestore', () => ({ queueOps: () => ({ ids: [], done: Promise.resolve({ ok: true }) }) }))
vi.mock('../hooks/useCollection', () => ({
  useCollection: (name, { dateRange, enabled = true } = {}) => ({
    ...emptyCollection(),
    data: enabled ? withinRange(data[name] || [], dateRange) : [],
  }),
}))
vi.mock('../hooks/useSettings', () => ({
  useSettings: () => ({ settings, save: vi.fn(), loading: false }),
}))
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u1' } }),
  AuthProvider: ({ children }) => children,
}))

const { default: History } = await import('./History')

const day = (m, d) => new Date(2026, m - 1, d, 12)

beforeEach(() => {
  for (const k of Object.keys(data)) delete data[k]
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 10, 28, 12))
  settings.accounts = [
    { id: 'a', label: 'MUFG', country: 'JP', openingBalance: 100000, openingBalanceAt: day(10, 1).toISOString() },
    { id: 'p', label: 'PayPay', country: 'JP' },
  ]
  data.expenses = [
    { id: 'e1', amount: 3000, paymentMethod: 'MUFG', store: 'Lawson', category: 'Food', date: day(10, 20) },
    { id: 'e2', amount: 1200, paymentMethod: 'MUFG', store: 'Aeon', category: 'Food', date: day(11, 5) },
    { id: 'e3', amount: 800, paymentMethod: 'PayPay', store: 'Doutor', category: 'Snacks', date: day(11, 6) },
    { id: 'e4', amount: 450, category: 'Snacks', store: 'Kiosk', date: day(11, 7) },
  ]
  data.income = [{ id: 'i1', amount: 250000, source: 'Salary', account: 'MUFG', date: day(11, 25) }]
})
afterEach(() => vi.useRealTimers())

describe('History, one account at a time', () => {
  it('shows only MUFG, and how its month adds up', () => {
    renderPage(<History />)
    const chips = screen.getByRole('group', { name: 'Show one account' })
    fireEvent.click(within(chips).getByRole('button', { name: 'MUFG' }))

    const summary = screen.getByRole('region', { name: 'MUFG, November 2026' })
    expect(summary.textContent).toContain('¥97,000 + ¥250,000 − ¥1,200 = ¥345,800')
    expect(screen.getByText('Aeon')).toBeInTheDocument()
    expect(screen.getByText('Salary')).toBeInTheDocument()
    expect(screen.queryByText('Doutor')).not.toBeInTheDocument()
    expect(screen.queryByText('Kiosk')).not.toBeInTheDocument()

    fireEvent.click(within(chips).getByRole('button', { name: 'PayPay' }))
    expect(screen.getByText('Doutor')).toBeInTheDocument()
    expect(screen.queryByText('Aeon')).not.toBeInTheDocument()
    expect(screen.getByText(/does not know the PayPay balance yet/)).toBeInTheDocument()

    fireEvent.click(within(chips).getByRole('button', { name: 'All accounts' }))
    expect(screen.getByRole('button', { name: 'Expenses' })).toBeInTheDocument()
  })

  it('lists what is not linked to any account, and opens it to fix', () => {
    renderPage(<History />)
    const chips = screen.getByRole('group', { name: 'Show one account' })
    fireEvent.click(within(chips).getByRole('button', { name: /Not linked\s*1/ }))
    expect(screen.getByText('Kiosk')).toBeInTheDocument()
    expect(screen.getByText(/No card or account/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Edit Kiosk/ }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})

describe('opened for one account', () => {
  it('shows that account straight away', () => {
    renderPage(<History />, { route: { pathname: '/history', state: { historyPlace: 'account:PayPay' } } })
    expect(screen.getByRole('region', { name: 'PayPay, November 2026' })).toBeInTheDocument()
    expect(screen.getByText('Doutor')).toBeInTheDocument()
  })
})
