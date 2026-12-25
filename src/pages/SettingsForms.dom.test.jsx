// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen } from '@testing-library/react'
import { renderPage, emptyCollection, balancesFixture } from '../test/harness'

// What the Settings forms write, and what they keep while you type.

const { save, toast, fetchCollectionOnce, queueOps, store, recurringUpdate, rows } = vi.hoisted(() => ({
  save: vi.fn(async () => {}),
  toast: vi.fn(),
  fetchCollectionOnce: vi.fn(async () => []),
  queueOps: vi.fn(() => ({ ids: [], done: new Promise(() => {}) })),
  store: { value: null, listeners: new Set() },
  recurringUpdate: vi.fn(async () => {}),
  rows: { expenses: [], recurring: [] },
}))

vi.mock('../lib/firebase', () => ({ db: {}, auth: {}, app: {} }))
vi.mock('../lib/firestore', async (importOriginal) => ({
  ...(await importOriginal()),
  fetchCollectionOnce,
  queueOps,
}))
// Settings that can change underneath the page, the way a snapshot does.
vi.mock('../hooks/useSettings', async () => {
  const { useEffect, useState } = await import('react')
  return {
    useSettings: () => {
      const [settings, setSettings] = useState(store.value)
      useEffect(() => {
        store.listeners.add(setSettings)
        return () => store.listeners.delete(setSettings)
      }, [])
      return { settings, save, loading: false }
    },
  }
})
vi.mock('../hooks/useCollection', () => ({
  useCollection: (name) => ({ ...emptyCollection(), data: name === 'expenses' ? rows.expenses : [] }),
}))
vi.mock('../hooks/useCollectionWriters', () => ({ useCollectionWriters: () => emptyCollection() }))
vi.mock('../hooks/useAccountBalances', () => ({ useAccountBalances: () => balancesFixture() }))
vi.mock('../hooks/useRecurring', () => ({
  useRecurring: () => ({ ...emptyCollection(), data: rows.recurring, update: recurringUpdate }),
}))
vi.mock('../hooks/useToday', () => ({ useToday: () => new Date(2026, 11, 19) }))
vi.mock('../context/ToastContext', () => ({
  useToast: () => ({ toast, dismiss: vi.fn() }),
  useToastList: () => [],
  ToastProvider: ({ children }) => children,
}))
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u1', email: 'owner@example.com' }, loading: false, login: vi.fn(), logout: vi.fn() }),
  AuthProvider: ({ children }) => children,
}))

const { default: Settings } = await import('./Settings')

const BASE = {
  accounts: [
    { id: 'a1', label: 'MUFG', country: 'JP', openingBalance: 100000, openingBalanceAt: '2026-07-01T00:00:00.000Z' },
    { id: 'a2', label: 'ICICI', country: 'IN' },
  ],
  budgets: { Food: 40000, Fun: 10000 },
  salaryAmount: 300000,
  salaryDate: 25,
}

const pushSettings = (value) =>
  act(() => {
    store.value = value
    store.listeners.forEach((fn) => fn(value))
  })
const open = (section) => fireEvent.click(screen.getByRole('button', { name: (n) => n.includes(section) }))

beforeEach(() => {
  vi.clearAllMocks()
  store.value = BASE
  rows.expenses = []
  rows.recurring = []
  const backing = new Map()
  globalThis.localStorage = {
    getItem: (k) => (backing.has(k) ? backing.get(k) : null),
    setItem: (k, v) => backing.set(k, String(v)),
    removeItem: (k) => backing.delete(k),
  }
})

describe('budgets', () => {
  // Cleared in the form, back again after saving: a merge kept the old key.
  it('saves the whole map, so a cleared budget is gone', async () => {
    renderPage(<Settings />)
    open('Monthly budgets')
    fireEvent.change(screen.getByLabelText(/^Food/), { target: { value: '' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save budgets' })))
    expect(save).toHaveBeenCalledWith({ budgets: { Fun: 10000 } })
  })

  // Rupee spending was added to the yen figure beside each budget.
  it('counts only yen spending against a yen budget', () => {
    rows.expenses = [
      { id: 'e1', category: 'Food', amount: 1200, country: 'JP' },
      { id: 'e2', category: 'Food', amount: 500, country: 'IN' },
    ]
    renderPage(<Settings />)
    open('Monthly budgets')
    expect(screen.getByLabelText(/^Food/).closest('label').textContent).toMatch(/1,200 spent this month/)
  })
})

describe('unsaved edits', () => {
  // Saving one section, or any settings change from elsewhere, re-copied the
  // whole document into the form and wiped what was typed in the others.
  it('survive a settings change while you type', () => {
    renderPage(<Settings />)
    open('Salary')
    fireEvent.change(screen.getByLabelText(/Salary amount/), { target: { value: '320000' } })
    pushSettings({ ...BASE, budgets: { Food: 45000 } })
    expect(screen.getByLabelText(/Salary amount/)).toHaveValue(320000)
  })

  it('show the new saved value in a field that was not touched', () => {
    renderPage(<Settings />)
    open('Salary')
    pushSettings({ ...BASE, salaryAmount: 310000 })
    expect(screen.getByLabelText(/Salary amount/)).toHaveValue(310000)
  })

  it('do not wait for the server to save', () => {
    save.mockImplementationOnce(() => new Promise(() => {}))
    renderPage(<Settings />)
    open('Salary')
    fireEvent.change(screen.getByLabelText(/Salary amount/), { target: { value: '320000' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save salary' }))
    expect(screen.getByText(/Saved/)).toBeInTheDocument()
  })
})

describe('renaming an account', () => {
  const rename = async () => {
    renderPage(<Settings />)
    open('Accounts')
    fireEvent.change(screen.getAllByPlaceholderText('Label')[0], { target: { value: 'MUFJ' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save accounts' })))
  }

  // The new name used to be saved first; a failed read then left every old
  // record pointing at a name that no longer existed.
  it('renames nothing when the records cannot be read', async () => {
    fetchCollectionOnce.mockRejectedValueOnce(new Error('offline'))
    await rename()
    expect(save).not.toHaveBeenCalled()
    expect(queueOps).not.toHaveBeenCalled()
    expect(toast).toHaveBeenCalledWith(expect.stringMatching(/nothing was renamed/))
  })

  it('writes the new name in the same commit as the re-tagged records', async () => {
    fetchCollectionOnce.mockImplementation(async (_uid, name) =>
      name === 'expenses' ? [{ id: 'e1', paymentMethod: 'MUFG' }] : []
    )
    await rename()
    expect(queueOps).toHaveBeenCalledTimes(1)
    const ops = queueOps.mock.calls[0][1]
    expect(ops.map((o) => [o.op, o.name, o.id])).toEqual([
      ['update', 'expenses', 'e1'],
      ['update', 'profile', 'settings'],
    ])
    expect(ops[1].data.accounts[0].label).toBe('MUFJ')
  })
})

describe('the recurring list', () => {
  it('shows a rupee item in rupees', () => {
    rows.recurring = [{ id: 'r1', kind: 'expense', label: 'SIP', amount: 5000, dayOfMonth: 5, active: true, paymentMethod: 'ICICI' }]
    renderPage(<Settings />)
    open('Recurring')
    expect(screen.getByText(/₹5,000/)).toBeInTheDocument()
  })

  // Resuming in December must not post the months it was paused for.
  it('marks the paused months done on resume', () => {
    rows.recurring = [{ id: 'r1', kind: 'expense', label: 'Gym', amount: 8000, dayOfMonth: 5, active: false, lastGeneratedMonth: '2026-08' }]
    renderPage(<Settings />)
    open('Recurring')
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
    return Promise.resolve().then(() =>
      expect(recurringUpdate).toHaveBeenCalledWith('r1', { active: true, lastGeneratedMonth: '2026-11' })
    )
  })
})
