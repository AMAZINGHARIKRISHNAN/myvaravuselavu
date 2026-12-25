// @vitest-environment jsdom
import { beforeEach, describe, it, expect, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'

const state = vi.hoisted(() => ({}))

vi.mock('../../hooks/useCollection', () => ({ useCollection: () => ({ data: state.expenses, loading: state.loading }) }))
vi.mock('../../hooks/useRecurring', () => ({ useRecurring: () => ({ data: state.recurring, loading: false }) }))
vi.mock('../../hooks/useSettings', () => ({
  useSettings: () => ({ settings: state.settings, loading: state.settings === null, save: state.save }),
}))
vi.mock('../../hooks/useToday', () => ({ useToday: () => state.today }))
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }))
vi.mock('../../context/ToastContext', () => ({ useToast: () => ({ toast: state.toast }) }))
vi.mock('../../lib/firestore', () => ({ queueOps: (...args) => state.queue(...args) }))
vi.mock('../../lib/backup', async (original) => ({ ...(await original()), saveBackupNow: (...args) => state.backup(...args) }))

const { default: BackupReminder } = await import('./BackupReminder')
const { default: MonthlyFound } = await import('./MonthlyFound')

const bill = (store, month, amount = 990) => ({ id: `${store}${month}`, store, amount, paymentMethod: 'MUFG', category: 'Bills', date: new Date(2026, month, 12) })
const daysAgo = (n) => new Date(state.today.getTime() - n * 86400000).toISOString()

beforeEach(() => {
  localStorage.clear()
  Object.assign(state, {
    today: new Date(2026, 11, 20, 18), loading: false, recurring: [], settings: {},
    expenses: [9, 10, 11].flatMap((m) => [bill('Netflix', m), bill('Gym', m, 7700), bill(`Once ${m}`, m), bill(`Other ${m}`, m)]),
    save: vi.fn(async () => {}), toast: vi.fn(), queue: vi.fn(() => ({ ids: ['x'] })), backup: vi.fn(async () => {}),
  })
})

describe('BackupReminder', () => {
  const card = () => screen.queryByRole('region', { name: 'Backup reminder' })

  it('asks after a month, or when there never was one', () => {
    render(<BackupReminder />).unmount()
    state.settings = { lastBackupAt: daysAgo(29) }
    const { unmount } = render(<BackupReminder />)
    expect(card()).toBeNull()
    unmount()
    state.settings = { lastBackupAt: daysAgo(34) }
    render(<BackupReminder />)
    expect(screen.getByText(/34 days ago/)).toBeInTheDocument()
  })

  it('leaves a new or still loading account alone', () => {
    state.expenses = state.expenses.slice(0, 3)
    const { unmount } = render(<BackupReminder />)
    expect(card()).toBeNull()
    unmount()
    state.settings = null
    render(<BackupReminder />)
    expect(card()).toBeNull()
  })

  it('saves in one tap, and stays when that fails', async () => {
    state.backup.mockRejectedValueOnce(new Error('offline'))
    render(<BackupReminder />)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save backup' })))
    expect(card()).toBeInTheDocument()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save backup' })))
    expect(state.backup).toHaveBeenLastCalledWith('u1')
    expect(card()).toBeNull()
  })

  it('stays away for a week after Later', () => {
    const { unmount } = render(<BackupReminder />)
    fireEvent.click(screen.getByRole('button', { name: 'Later' }))
    expect(card()).toBeNull()
    unmount()
    render(<BackupReminder />).unmount()
    expect(card()).toBeNull()
    localStorage.setItem('vs_backup_later', String(Date.now() - 1))
    render(<BackupReminder />)
    expect(card()).toBeInTheDocument()
  })
})

describe('MonthlyFound', () => {
  it('asks about one at a time and adds it as a monthly item', () => {
    render(<MonthlyFound />)
    expect(screen.getByText('Is Netflix a monthly payment?')).toBeInTheDocument()
    expect(screen.getByText(/¥990 around the 12th, 3 times so far/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Yes, monthly' }))
    expect(state.queue.mock.calls[0][1]).toEqual([
      { op: 'set', name: 'recurring', data: expect.objectContaining({ label: 'Netflix', amount: 990, dayOfMonth: 12, lastGeneratedMonth: '2026-12' }) },
    ])
    expect(screen.getByText('Is Gym a monthly payment?')).toBeInTheDocument()
  })

  it('remembers a no', async () => {
    state.settings = { notMonthly: ['old'] }
    render(<MonthlyFound />)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'No' })))
    const [saved] = state.save.mock.calls[0]
    expect(saved.notMonthly).toEqual(['old', expect.stringContaining('netflix')])
    expect(screen.queryByText(/Netflix/)).toBeNull()
  })

  it('waits until everything is loaded', () => {
    state.loading = true
    const { container } = render(<MonthlyFound />)
    expect(container).toBeEmptyDOMElement()
  })
})
