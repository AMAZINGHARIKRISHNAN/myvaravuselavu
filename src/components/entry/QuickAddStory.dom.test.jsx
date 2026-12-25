// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen } from '@testing-library/react'
import { renderPage, SETTINGS, emptyCollection, balancesFixture } from '../../test/harness'

// Two purchases in one sentence used to be logged as one expense for the first
// amount, the rest silently dropped. A story now goes to conversational entry,
// and when that can't run it says why and offers the other two ways in.

const { ai } = vi.hoisted(() => ({
  ai: { key: true, enabled: true, online: true, ask: null },
}))
vi.mock('../../lib/ai', async (importOriginal) => ({
  ...(await importOriginal()),
  hasApiKey: () => ai.key,
  aiEnabled: () => ai.enabled,
  isOnline: () => ai.online,
  rateCheck: () => ({ ok: true }),
  isAvailable: () => ai.key && ai.enabled && ai.online,
  // The real one reads the module's own checks, which a mock cannot reach.
  unavailableReason: () =>
    !ai.key
      ? 'No Gemini key is set up in this build, so only the normal forms work.'
      : !ai.enabled
        ? 'Conversational entry is switched off. Turn it on in Settings → AI.'
        : !ai.online
          ? 'You are offline. Use the normal form, or try again when you are connected.'
          : null,
  ask: (...args) => ai.ask(...args),
}))
vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, app: {} }))
vi.mock('../../hooks/useCollection', () => ({ useCollection: () => emptyCollection() }))
vi.mock('../../hooks/useCollectionWriters', () => ({ useCollectionWriters: () => emptyCollection() }))
vi.mock('../../hooks/useSettings', () => ({
  useSettings: () => ({ settings: SETTINGS, save: vi.fn(), loading: false }),
}))
vi.mock('../../hooks/useAccountBalances', () => ({ useAccountBalances: () => balancesFixture() }))
vi.mock('../../hooks/useQueuedSave', () => ({ useQueuedSave: () => vi.fn(() => ({ ids: [], done: new Promise(() => {}) })) }))
vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u1' }, loading: false, login: vi.fn(), logout: vi.fn() }),
  AuthProvider: ({ children }) => children,
}))

const { default: QuickAdd } = await import('./QuickAdd')

const STORY = 'Lunch 1200 at Saizeriya with the MUFJ card, and 3400 for food at Aeon yesterday in cash'
const type = (text) => {
  fireEvent.change(screen.getByPlaceholderText(/e\.g\. coffee 450/i), { target: { value: text } })
  fireEvent.click(screen.getByRole('button', { name: 'Add' }))
}

beforeEach(() => {
  Object.assign(ai, { key: true, enabled: true, online: true, ask: vi.fn() })
  const backing = new Map()
  globalThis.localStorage = {
    getItem: (k) => (backing.has(k) ? backing.get(k) : null),
    setItem: (k, v) => backing.set(k, String(v)),
    removeItem: (k) => backing.delete(k),
    clear: () => backing.clear(),
  }
})

describe('a story typed into quick add', () => {
  it('is not logged as one expense for its first amount', () => {
    renderPage(<QuickAdd />)
    type(STORY)
    expect(screen.getByText(/reads like more than one entry/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Save expense/ })).not.toBeInTheDocument()
  })

  it('goes to conversational entry and comes back as records to check', async () => {
    ai.ask.mockResolvedValue({
      records: [
        { kind: 'expense', amount: 1200, category: 'Food', paymentMethod: 'MUFJ', store: 'Saizeriya', date: '2026-12-18' },
        { kind: 'expense', amount: 3400, category: 'Food', paymentMethod: 'Cash', country: 'JP', store: 'Aeon', date: '2026-12-18' },
      ],
      questions: [],
    })
    renderPage(<QuickAdd />)
    type(STORY)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Describe it' })))
    expect(ai.ask).toHaveBeenCalledWith(expect.stringContaining('Saizeriya'), expect.objectContaining({ feature: 'entry', json: true }))
    expect(screen.getByText(/That reads as 2 records/)).toBeInTheDocument()
  })

  it('says why when the model could not read it, and keeps the other ways in', async () => {
    ai.ask.mockRejectedValue(new Error('ai: The model is busy'))
    renderPage(<QuickAdd />)
    type(STORY)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Describe it' })))
    expect(screen.getByText(/Could not read that \(The model is busy\)/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Log .*1,200 only/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Open the form/ })).toBeInTheDocument()
  })

  it('explains when conversational entry is switched off, and never calls the model', () => {
    ai.enabled = false
    renderPage(<QuickAdd />)
    type(STORY)
    expect(screen.getByText(/Conversational entry is switched off/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Describe it' })).not.toBeInTheDocument()
    expect(ai.ask).not.toHaveBeenCalled()
  })

  it('still lets the first amount be logged on its own', () => {
    ai.key = false
    renderPage(<QuickAdd />)
    type(STORY)
    fireEvent.click(screen.getByRole('button', { name: /Log .*1,200 only/ }))
    expect(screen.queryByText(/reads like more than one entry/i)).not.toBeInTheDocument()
  })
})
