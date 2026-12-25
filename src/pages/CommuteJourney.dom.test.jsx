// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderPage, SETTINGS } from '../test/harness'
import Commute from './Commute'

const { queueOps, add, records, settingsState, save, toast } = vi.hoisted(() => ({
  queueOps: vi.fn(),
  toast: vi.fn(),
  add: vi.fn(),
  records: {},
  settingsState: { commute: null },
  save: vi.fn(),
}))
vi.mock('../lib/firestore', () => ({ queueOps }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }))
vi.mock('../context/ToastContext', () => ({ useToast: () => ({ toast }), ToastProvider: ({ children }) => children }))
vi.mock('../hooks/useCollection', () => ({ useCollection: (name) => ({ data: records[name] || [], loading: false, add, update: vi.fn(), remove: vi.fn() }) }))
vi.mock('../hooks/useSettings', () => ({ useSettings: () => ({ settings: { ...SETTINGS, commute: settingsState.commute }, loading: false, save }) }))

// On, asking first, with every day already dealt with, so nothing is due.
const ENABLED = {
  enabled: true, startDate: '2026-01-05', endDate: null, doneThrough: '2999-01-01', autoAdd: false,
  perDay: 560, fare: 280, method: 'Pasmo',
}
const todayKey = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
// The server never answers: every save here must still finish on the phone.
const neverConfirmed = (uid, ops) => ({ ids: ops.map((o, i) => o.id ?? `id${i}`), done: new Promise(() => {}) })

beforeEach(() => {
  vi.clearAllMocks()
  Object.keys(records).forEach((key) => delete records[key])
  settingsState.commute = ENABLED
  queueOps.mockImplementation(neverConfirmed)
  save.mockReturnValue(new Promise(() => {}))
})

afterEach(() => vi.useRealTimers())

describe('Commute UI after component extraction', () => {
  it('does not generate weekday expenses even with legacy auto enabled', () => {
    settingsState.commute = { enabled: true, auto: true, lastGenerated: '2026-10-09', fare: 280, method: 'Pasmo' }
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 9, 12, 12))
    const { unmount } = renderPage(<Commute />)
    expect(queueOps).not.toHaveBeenCalled()
    expect(add).not.toHaveBeenCalled()
    unmount()
    vi.setSystemTime(new Date(2026, 9, 13, 12))
    renderPage(<Commute />)
    expect(queueOps).not.toHaveBeenCalled()
    expect(add).not.toHaveBeenCalled()
  })
  it('opens the trip form and saves linked records without waiting for the server', async () => {
    renderPage(<Commute />)
    fireEvent.click(screen.getByRole('button', { name: 'Add a trip' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save trip' }))
    expect(queueOps).toHaveBeenCalledTimes(1)
    const ops = queueOps.mock.calls[0][1]
    expect(ops.map((op) => op.name)).toEqual(['commuteTrips', 'expenses'])
    expect(ops[0].data(['trip', 'expense'])).toMatchObject({ leg: 'toOffice', amount: 280, method: 'Pasmo', expenseId: 'expense' })
    expect(ops[1].data(['trip', 'expense'])).toMatchObject({ amount: 280, commuteTripId: 'trip', country: 'JP' })
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save trip' })).not.toBeInTheDocument())
  })
  it('keeps a trip draft that could not be queued available for retry', async () => {
    queueOps.mockImplementationOnce(() => {
      throw new Error('offline')
    })
    renderPage(<Commute />)
    fireEvent.click(screen.getByRole('button', { name: 'Add a trip' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save trip' }))
    expect(await screen.findByText('Could not save. Try again.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save trip' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Save trip' }))
    await waitFor(() => expect(queueOps).toHaveBeenCalledTimes(2))
  })
  it('logs a leg from the Today card at once, and says so when it cannot', async () => {
    renderPage(<Commute />)
    fireEvent.click(screen.getByRole('button', { name: /to office/i }))
    expect(queueOps).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.queryByText('Logging…')).not.toBeInTheDocument())
    queueOps.mockImplementationOnce(() => {
      throw new Error('Too many changes')
    })
    fireEvent.click(screen.getByRole('button', { name: /to home/i }))
    expect(toast).toHaveBeenCalledWith(expect.stringMatching(/Too many changes/))
  })
  it('will not open a trip that is already on a report from the Today card', () => {
    records.commuteTrips = [{ id: 't1', date: new Date(), dateKey: todayKey(), leg: 'toOffice', amount: 280, method: 'Pasmo', claimId: 'c1' }]
    renderPage(<Commute />)
    fireEvent.click(screen.getByRole('button', { name: /to office/i }))
    expect(toast).toHaveBeenCalledWith(expect.stringMatching(/In a claim/))
    expect(screen.queryByRole('button', { name: 'Save trip' })).not.toBeInTheDocument()
  })
  it('mounts the pass form with only yen funding sources', () => {
    renderPage(<Commute />)
    fireEvent.click(screen.getByRole('button', { name: /add pass/i }))
    expect(screen.getByLabelText(/pass cost/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'MUFJ' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'ICICI' })).not.toBeInTheDocument()
  })
  it('adding a pass re-checks trips already logged in its window', async () => {
    const d = new Date()
    records.commuteTrips = [{ id: 't1', date: d, dateKey: todayKey(), leg: 'toOffice', amount: 280, method: 'Pasmo', expenseId: 'e1', passCovered: false }]
    renderPage(<Commute />)
    fireEvent.click(screen.getByRole('button', { name: /add pass/i }))
    fireEvent.change(screen.getByLabelText(/pass cost/i), { target: { value: '9000' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add pass' }))
    await waitFor(() => expect(queueOps).toHaveBeenCalledTimes(1))
    expect(queueOps.mock.calls[0][1].map((o) => [o.op, o.name, o.id])).toEqual([
      ['set', 'commutePasses', undefined],
      ['set', 'expenses', undefined],
      ['update', 'commuteTrips', 't1'],
      ['delete', 'expenses', 'e1'],
    ])
  })
  it('opens the extracted calendar day view for an existing ride, and deletes with undo', () => {
    const today = new Date()
    records.commuteTrips = [{ id: 'trip', date: today, dateKey: todayKey(), leg: 'toOffice', amount: 280, method: 'Pasmo', reimbursable: true, expenseId: 'e1' }]
    renderPage(<Commute />)
    // Logged calendar days have a complete accessible label including the date.
    const calendar = screen.getByRole('heading', { name: /commute calendar/i }).parentElement.parentElement
    const dayButton = [...calendar.querySelectorAll('button')].find((button) => button.textContent.trim().startsWith(String(today.getDate())) && button.textContent.includes('280'))
    expect(dayButton).toBeTruthy()
    fireEvent.click(dayButton)
    expect(screen.getByRole('button', { name: /add another trip this day/i })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Delete To office' }))
    // Hidden at once, written only when the undo window closes.
    expect(toast).toHaveBeenCalledWith('Trip deleted', expect.objectContaining({ actionLabel: 'Undo' }))
    expect(screen.queryByRole('button', { name: 'Delete To office' })).not.toBeInTheDocument()
    expect(queueOps).not.toHaveBeenCalled()
    act(() => toast.mock.calls.at(-1)[1].onExpire())
    expect(queueOps.mock.calls[0][1]).toEqual([
      { op: 'delete', name: 'commuteTrips', id: 'trip' },
      { op: 'delete', name: 'expenses', id: 'e1' },
    ])
  })
  it('is only the switch while commute mode is off, and says the past is kept', () => {
    settingsState.commute = { ...ENABLED, enabled: false }
    records.commuteTrips = [{ id: 't1', date: new Date(), dateKey: todayKey(), leg: 'toOffice', amount: 280 }]
    renderPage(<Commute />)
    expect(screen.getByRole('switch', { name: 'Commute mode' })).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByText(/1 past commute day is kept/)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /commute calendar/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add a trip' })).not.toBeInTheDocument()
  })
  it('does not wait on the server to switch off', () => {
    renderPage(<Commute />)
    fireEvent.click(screen.getByRole('switch', { name: 'Commute mode' }))
    expect(toast).toHaveBeenCalledWith(expect.stringMatching(/Commute mode is off/))
  })
})
