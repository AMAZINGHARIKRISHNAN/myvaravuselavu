// @vitest-environment jsdom
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'
import { renderPage, SETTINGS, emptyCollection } from '../test/harness'

// Proves the wiring, not the arithmetic: that the balance the Wallet page shows
// is the balance the runway signal receives, and that the month on screen —
// not today — decides what the forecasts are about. The maths is pinned in
// forecast.test.js.
//
// The raw "Forecast signals" debug panel is gone, so the signals are read from
// what the narrated summary is handed.

const { captured, state } = vi.hoisted(() => ({ captured: { signals: null }, state: { settings: null } }))

vi.mock('../lib/firebase', () => ({ db: {}, auth: {}, app: {} }))
// Review hides everything behind a "nothing happened this month" empty state,
// so the fixture has to contain a month — which is the realistic path anyway.
vi.mock('../hooks/useCollection', () => ({
  useCollection: (name) => {
    const base = emptyCollection()
    if (name === 'expenses') {
      return {
        ...base,
        data: [
          { id: 'e1', amount: 50000, category: 'Food', country: 'JP', store: 'Lawson', date: new Date() },
          // Rupees at an Indian shop: a bigger number, in other money.
          { id: 'e2', amount: 90000, category: 'Shopping', country: 'IN', paymentMethod: 'UPI', store: 'Big Bazaar', date: new Date() },
        ],
      }
    }
    if (name === 'income') {
      return { ...base, data: [{ id: 'i1', amount: 300000, account: 'MUFJ', country: 'JP', date: new Date() }] }
    }
    return base
  },
}))
vi.mock('../hooks/useCollectionWriters', () => ({ useCollectionWriters: () => emptyCollection() }))
vi.mock('../hooks/useSettings', () => ({
  useSettings: () => ({ settings: state.settings, save: vi.fn(), loading: false }),
}))
vi.mock('../hooks/useRecurring', () => ({ useRecurring: () => ({ ...emptyCollection(), save: vi.fn() }) }))
vi.mock('../hooks/useBatchOps', () => ({ useBatchOps: () => vi.fn(async () => []) }))
vi.mock('../hooks/useLiveRate', () => ({ useLiveRate: () => ({ rate: 0.55, loading: false }) }))
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u1' }, loading: false, logout: vi.fn() }),
}))
vi.mock('../components/dashboard/NarratedSignals', () => ({
  default: ({ signals }) => {
    captured.signals = signals
    return null
  },
}))

// A known, distinctive balance — a figure that could only reach the signals by
// being read from this hook.
const KNOWN_YEN = 289200
const KNOWN_RUPEES = 82100
vi.mock('../hooks/useAccountBalances', () => ({
  useAccountBalances: () => ({
    balances: [
      { id: 'a1', label: 'MUFJ', country: 'JP', balance: KNOWN_YEN },
      { id: 'a2', label: 'ICICI', country: 'IN', balance: KNOWN_RUPEES },
    ],
    hasTracked: true,
    hasAccounts: true,
    loading: false,
  }),
}))

const { default: Review } = await import('./Review')

const runway = (currency) =>
  captured.signals.find((s) => s.kind === 'salaryRunway' && s.currency === currency)

beforeEach(() => {
  captured.signals = null
  state.settings = { ...SETTINGS }
  // Past the 25th, so Review opens on the current month.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 26, 12))
})

afterEach(() => vi.useRealTimers())

// The first render pays for transforming the page; under full-suite load
// that alone can pass the default 5s.
describe('the forecasts on Review', { timeout: 20000 }, () => {
  it('feeds the runway the real yen balance, not zero', () => {
    renderPage(<Review />, { route: '/review' })
    expect(runway('JP').available).toBe(KNOWN_YEN)
  })

  it('feeds the rupee runway its own accounts', () => {
    renderPage(<Review />, { route: '/review' })
    expect(runway('IN').available).toBe(KNOWN_RUPEES)
  })

  // settings.salaryDay was never written; the field is salaryDate.
  it('counts down to the salary date the settings actually hold', () => {
    state.settings = { ...SETTINGS, salaryDate: 10 }
    renderPage(<Review />, { route: '/review' })
    // 26 Dec → 10 Jan.
    expect(runway('JP').daysToSalary).toBe(15)
  })

  // A finished month used to be forecast as of today: "11 days in", with a
  // payday runway for a month that was already over.
  it('reads a past month as of its last day, with nothing forward-looking', () => {
    renderPage(<Review />, { route: '/review' })
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }))
    expect(screen.getByText(/November 2026 review/)).toBeInTheDocument()
    expect(captured.signals.some((s) => s.kind === 'salaryRunway')).toBe(false)
    const monthEnd = captured.signals.find((s) => s.kind === 'monthEnd' && s.currency === 'JP')
    expect(monthEnd).toBeTruthy()
    expect(monthEnd.daysLeft).toBe(1)
  })

  it('no longer shows the raw signal dump', () => {
    const { container } = renderPage(<Review />, { route: '/review' })
    expect(container.textContent).not.toMatch(/forecast signals/i)
  })
})

describe('Biggest stores on Review', { timeout: 20000 }, () => {
  it('ranks yen spending only — a rupee shop is not shown as yen', () => {
    const { container } = renderPage(<Review />, { route: '/review' })
    expect(container.textContent).toContain('Lawson')
    expect(container.textContent).not.toContain('Big Bazaar')
  })
})
