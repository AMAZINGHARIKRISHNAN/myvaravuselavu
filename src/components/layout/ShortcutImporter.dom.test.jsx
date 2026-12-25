// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, act } from '@testing-library/react'

const { queueOps, subscribe, toast, state } = vi.hoisted(() => ({
  queueOps: vi.fn(),
  subscribe: vi.fn(),
  toast: vi.fn(),
  state: { settings: null },
}))
vi.mock('../../lib/firestore', () => ({ queueOps, subscribeToShortcutInbox: subscribe }))
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }))
vi.mock('../../hooks/useSettings', () => ({ useSettings: () => ({ settings: state.settings }) }))
vi.mock('../../context/ToastContext', () => ({ useToast: () => ({ toast }) }))

const { default: ShortcutImporter } = await import('./ShortcutImporter')

let deliver
beforeEach(() => {
  vi.clearAllMocks()
  state.settings = { shortcutKey: 'k'.repeat(64), accounts: [{ label: 'Rakuten Debit', country: 'JP' }] }
  subscribe.mockImplementation((_uid, { onData }) => {
    deliver = onData
    return () => {}
  })
})

describe('importing Shortcut entries', () => {
  it('does not listen until a Shortcut key exists', () => {
    state.settings = { accounts: [] }
    render(<ShortcutImporter />)
    expect(subscribe).not.toHaveBeenCalled()
  })

  it('turns each entry into an expense and removes it, in one commit', () => {
    render(<ShortcutImporter />)
    act(() => deliver([{ id: 'a1', amount: 500, item: 'Lunch', payment: 'rakuten' }]))
    expect(queueOps).toHaveBeenCalledTimes(1)
    const ops = queueOps.mock.calls[0][1]
    expect(ops.map((o) => [o.op, o.name, o.id])).toEqual([
      ['set', 'expenses', 'sc-a1'],
      ['delete', 'shortcutInbox', 'a1'],
    ])
    expect(ops[0].data).toMatchObject({ amount: 500, note: 'Lunch', paymentMethod: 'Rakuten Debit', needsCategory: true })
    expect(toast).toHaveBeenCalledWith(expect.stringMatching(/1 Shortcut entry added/))
  })

  it('imports an entry once even if it shows up again before its delete lands', () => {
    render(<ShortcutImporter />)
    const entry = { id: 'a1', amount: 500, payment: 'cash' }
    act(() => deliver([entry]))
    act(() => deliver([entry]))
    expect(queueOps).toHaveBeenCalledTimes(1)
  })
})
