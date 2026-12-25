// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { ToastProvider } from '../context/ToastContext'

// The credit used to be written again on every launch until the server
// confirmed it, because the month marker was only saved after that. An edit to
// the month's credit — or deleting it — was undone at the next open.

const queueOps = vi.fn(() => ({ ids: ['edenred-2026-12'], done: new Promise(() => {}) }))
const saveSettings = vi.fn(() => new Promise(() => {})) // the server never answers
let settings = {}
let recharges = { data: [], loading: false }

vi.mock('../lib/firebase', () => ({ db: {}, auth: {}, app: {} }))
vi.mock('../lib/firestore', () => ({ queueOps: (...args) => queueOps(...args) }))
vi.mock('./useSettings', () => ({ useSettings: () => ({ settings, save: saveSettings, loading: false }) }))
vi.mock('./useCollection', () => ({ useCollection: () => recharges }))
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u1' }, loading: false }),
}))

const { useEdenredCredit } = await import('./useEdenredCredit')
const wrapper = ({ children }) => <ToastProvider>{children}</ToastProvider>

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 19, 9))
  settings = { edenredLastCredit: '2026-11' }
  recharges = { data: [], loading: false }
})
afterEach(() => vi.useRealTimers())

describe('useEdenredCredit', () => {
  it('queues the credit and sets the month marker at once, without waiting', () => {
    const { rerender } = renderHook(() => useEdenredCredit(), { wrapper })
    expect(queueOps).toHaveBeenCalledTimes(1)
    expect(queueOps.mock.calls[0][1].map((o) => o.id)).toEqual(['edenred-2026-12'])
    expect(saveSettings).toHaveBeenCalledWith({ edenredLastCredit: '2026-12' })
    // The server has said nothing yet; another render must not write again.
    rerender()
    expect(queueOps).toHaveBeenCalledTimes(1)
  })

  it('leaves an existing credit alone and only sets the marker', () => {
    recharges = { data: [{ id: 'edenred-2026-12', card: 'Edenred', amount: 8000 }], loading: false }
    renderHook(() => useEdenredCredit(), { wrapper })
    expect(queueOps).not.toHaveBeenCalled()
    expect(saveSettings).toHaveBeenCalledWith({ edenredLastCredit: '2026-12' })
  })

  it('waits for the card history before deciding', () => {
    recharges = { data: [], loading: true }
    renderHook(() => useEdenredCredit(), { wrapper })
    expect(queueOps).not.toHaveBeenCalled()
    expect(saveSettings).not.toHaveBeenCalled()
  })

  it('does nothing once the month is marked', () => {
    settings = { edenredLastCredit: '2026-12' }
    renderHook(() => useEdenredCredit(), { wrapper })
    expect(queueOps).not.toHaveBeenCalled()
    expect(saveSettings).not.toHaveBeenCalled()
  })
})
