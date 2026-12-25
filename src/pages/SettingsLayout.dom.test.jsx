// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, fireEvent } from '@testing-library/react'
import { renderPage, SETTINGS, emptyCollection, balancesFixture } from '../test/harness'

// Settings is a page of folded sections, read top to bottom. The app has one
// look, so there is no Appearance section: no theme, suit, sound or voice.

vi.mock('../lib/firebase', () => ({ db: {}, auth: {}, app: {} }))
vi.mock('../hooks/useCollection', () => ({ useCollection: () => emptyCollection() }))
vi.mock('../hooks/useCollectionWriters', () => ({ useCollectionWriters: () => emptyCollection() }))
vi.mock('../hooks/useSettings', () => ({
  useSettings: () => ({ settings: SETTINGS, save: vi.fn(), loading: false }),
}))
vi.mock('../hooks/useAccountBalances', () => ({ useAccountBalances: () => balancesFixture() }))
vi.mock('../hooks/useRecurring', () => ({ useRecurring: () => ({ ...emptyCollection(), save: vi.fn() }) }))
vi.mock('../hooks/useBatchOps', () => ({ useBatchOps: () => vi.fn(async () => []) }))
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: { uid: 'u1', email: 'owner@example.com' },
    loading: false,
    login: vi.fn(),
    logout: vi.fn(),
  }),
  AuthProvider: ({ children }) => children,
}))

const { default: Settings } = await import('./Settings')

// In the order they are meant to be read: the settings that decide figures,
// then how the app behaves, then the things touched once a year.
const SECTIONS = [
  'Accounts',
  'Salary',
  'Monthly budgets',
  'Recurring',
  'Goals',
  'AI (Gemini)',
  'Menu',
  'Backup',
  'iPhone Shortcut',
  'App lock',
]

beforeEach(() => {
  const backing = new Map()
  globalThis.localStorage = {
    getItem: (k) => (backing.has(k) ? backing.get(k) : null),
    setItem: (k, v) => backing.set(k, String(v)),
    removeItem: (k) => backing.delete(k),
  }
})

describe('settings reads as one list of sections', () => {
  it('shows every section, and opens none of them', () => {
    renderPage(<Settings />)
    for (const name of SECTIONS) {
      // A function matcher, because "AI (Gemini)" as a raw regex would
      // match "AI Gemini" — and the name also carries the subtitle.
      expect(screen.getByRole('button', { name: (n) => n.includes(name) })).toBeInTheDocument()
    }
    // A folded section's contents are not merely hidden — they are not rendered.
    expect(screen.queryByText(/Conversational entry/i)).not.toBeInTheDocument()
  })

  it('has no theme, suit, sound or voice controls left', () => {
    renderPage(<Settings />)
    expect(screen.queryByRole('button', { name: /Appearance/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/Suit up|Voice casting|Light or dark/i)).not.toBeInTheDocument()
  })

  // A two-column grid fills across before it fills down, which read in an
  // order nobody chose and left holes when one section opened.
  it('reads top to bottom in one column, in the intended order', () => {
    renderPage(<Settings />)
    const headings = [...document.querySelectorAll('h2')].map((h) => h.textContent)
    // Commute mode is a switch, not a folded section.
    const all = [...SECTIONS]
    all.splice(all.indexOf('Goals') + 1, 0, 'Commute mode')
    expect(headings).toEqual(all)
  })

  it('every section says what is inside it before being opened', () => {
    renderPage(<Settings />)
    expect(screen.getByText(/Receipts, payslips, describe-it entry and insights/i)).toBeInTheDocument()
  })

  it('opens the AI switches in one tap', () => {
    renderPage(<Settings />)
    fireEvent.click(screen.getByRole('button', { name: (n) => n.includes('AI (Gemini)') }))
    expect(screen.getByText(/Conversational entry/i)).toBeInTheDocument()
  })

  // The two things worth seeing without opening anything: whose account this
  // is, and the way out of it.
  it('keeps the account and the way out in plain sight', () => {
    renderPage(<Settings />)
    expect(screen.getByText('owner@example.com')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Sign out/i })).toBeInTheDocument()
  })

  it('opens sections independently of each other', () => {
    renderPage(<Settings />)
    fireEvent.click(screen.getByRole('button', { name: /Salary/i }))
    expect(screen.queryByText(/Conversational entry/i)).not.toBeInTheDocument()
  })
})
