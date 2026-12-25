// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import { renderPage, SETTINGS, emptyCollection } from '../test/harness'

const { state } = vi.hoisted(() => ({ state: { loading: false, records: {} } }))

vi.mock('../lib/firebase', () => ({ db: {}, auth: {}, app: {} }))
vi.mock('../hooks/useCollection', () => ({
  useCollection: (name) => ({ ...emptyCollection(), loading: state.loading, data: state.records[name] || [] }),
}))
vi.mock('../hooks/useSettings', () => ({ useSettings: () => ({ settings: SETTINGS, save: vi.fn(), loading: false }) }))

const { default: Charts } = await import('./Charts')

beforeEach(() => {
  state.loading = false
  state.records = {}
})

// The first render pays for transforming the page; under full-suite load
// that alone can pass the default 5s.
describe('Charts', { timeout: 20000 }, () => {
  // Every chart reads as empty until the records arrive, which used to flash
  // "Not enough history yet" at an account with plenty of it.
  it('shows a placeholder while loading instead of "Not enough history"', () => {
    state.loading = true
    const { container } = renderPage(<Charts />)
    expect(container.querySelector('[aria-busy="true"]')).toBeTruthy()
    expect(screen.queryByText(/not enough history/i)).not.toBeInTheDocument()
  })

  // Edenred can only be yen. A lunch once stored as country 'IN' counts as yen
  // in the year totals, so the pies must agree rather than open an India tab.
  it('splits the pies by the card that paid, like the year totals', () => {
    state.records.expenses = [
      { id: 'e1', amount: 900, category: 'Food', paymentMethod: 'Edenred', country: 'IN', date: new Date() },
    ]
    renderPage(<Charts />)
    expect(screen.queryByRole('button', { name: /india/i })).not.toBeInTheDocument()
    expect(screen.getByText(/spend by category \(this month\)/i)).toBeInTheDocument()
    expect(screen.queryByText('No expenses yet this month')).not.toBeInTheDocument()
  })
})
