// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen } from '@testing-library/react'
import { renderPage, emptyCollection } from '../../test/harness'

const { save, queueOps, state } = vi.hoisted(() => ({
  save: vi.fn(async () => {}),
  queueOps: vi.fn(),
  state: { commute: null, records: {}, loading: false },
}))
vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, app: {} }))
vi.mock('../../lib/firestore', () => ({ queueOps }))
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }))
vi.mock('../../hooks/useSettings', () => ({ useSettings: () => ({ settings: { commute: state.commute }, save }) }))
vi.mock('../../hooks/useCollection', () => ({
  useCollection: (name) => ({ ...emptyCollection(), loading: state.loading, data: state.records[name] || [] }),
}))

const { default: CommuteMode } = await import('./CommuteMode')
const { default: CommuteDue, CommuteAutoAdd } = await import('./CommuteDue')

// Thursday 4 June 2026. No public holidays that month.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 5, 4, 20))
  vi.clearAllMocks()
  queueOps.mockImplementation((_uid, ops) => ({ ids: ops.map((o, i) => o.id ?? `n${i}`), done: new Promise(() => {}) }))
  Object.assign(state, { commute: null, records: {}, loading: false })
})
afterEach(() => vi.useRealTimers())

const ON = {
  enabled: true, startDate: '2026-06-01', endDate: null, perDay: 561, fare: 280.5, method: 'Suica',
  stops: ['Home', 'Tenjin', 'Office'], days: [1, 2, 3, 4, 5], autoAdd: true, doneThrough: '2026-06-02',
}
const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const written = (call = 0) => {
  const ops = queueOps.mock.calls[call][1]
  const ids = ops.map((o, i) => o.id ?? `n${i}`)
  return ops.map((o) => ({ ...o, data: typeof o.data === 'function' ? o.data(ids) : o.data }))
}

describe('switching commute mode on', () => {
  it('reads a short route with its cost, and saves nothing until confirmed', async () => {
    renderPage(<CommuteMode />)
    expect(screen.getByRole('switch', { name: 'Commute mode' })).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(screen.getByRole('switch', { name: 'Commute mode' }))
    type('Route', 'home > tenjin > office 560 suica')
    expect(screen.getByRole('list', { name: 'Route' })).toHaveTextContent('HomeTenjinchangeOffice')
    expect(screen.getByLabelText(/Cost for one day/)).toHaveValue(560)
    expect(save).not.toHaveBeenCalled()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Switch on' })))
    expect(save).toHaveBeenCalledWith({
      commute: {
        enabled: true, route: 'home > tenjin > office 560 suica', stops: ['Home', 'Tenjin', 'Office'],
        perDay: 560, fare: 280, method: 'Suica', startDate: '2026-06-04', endDate: null,
        days: [1, 2, 3, 4, 5], autoAdd: true, doneThrough: null,
      },
    })
  })

  it('says what is missing instead of saving', () => {
    renderPage(<CommuteMode />)
    fireEvent.click(screen.getByRole('switch', { name: 'Commute mode' }))
    fireEvent.click(screen.getByRole('button', { name: 'Switch on' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Type what one day costs.')
    type(/Cost for one day/, '560')
    type('To (optional)', '2026-06-01')
    expect(screen.getByRole('alert')).toHaveTextContent('The end date is before the start date.')
    fireEvent.click(screen.getByRole('button', { name: 'Switch on' }))
    expect(save).not.toHaveBeenCalled()
  })

  it('shows how much an earlier start date adds before saving', () => {
    renderPage(<CommuteMode />)
    fireEvent.click(screen.getByRole('switch', { name: 'Commute mode' }))
    type(/Cost for one day/, '560')
    type('From', '2026-06-01')
    expect(screen.getByText(/4 days so far, .2,240/)).toBeInTheDocument()
  })

  it('switches off with one tap and keeps the details', async () => {
    state.commute = ON
    renderPage(<CommuteMode />)
    await act(async () => fireEvent.click(screen.getByRole('switch', { name: 'Commute mode' })))
    expect(save).toHaveBeenCalledWith({ commute: { ...ON, enabled: false } })
  })

  it('keeps finished days finished when only the cost changes', async () => {
    state.commute = ON
    renderPage(<CommuteMode />)
    fireEvent.click(screen.getByRole('button', { name: 'Change' }))
    type(/Cost for one day/, '600')
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })))
    expect(save.mock.calls[0][0].commute).toMatchObject({ perDay: 600, doneThrough: '2026-06-02' })
  })
})

describe('days adding themselves', () => {
  it('adds each day there and back, once, and ticks them off together', () => {
    state.commute = ON
    renderPage(<CommuteAutoAdd />)
    expect(queueOps).toHaveBeenCalledTimes(1)
    const ops = written()
    const trips = ops.filter((o) => o.name === 'commuteTrips')
    const spent = ops.filter((o) => o.name === 'expenses')
    expect(trips.map((t) => [t.data.dateKey, t.data.leg, t.data.amount])).toEqual([
      ['2026-06-03', 'toOffice', 281], ['2026-06-03', 'toHome', 280],
      ['2026-06-04', 'toOffice', 281], ['2026-06-04', 'toHome', 280],
    ])
    expect(spent.reduce((s, e) => s + e.data.amount, 0)).toBe(561 * 2)
    expect(spent[0].data).toMatchObject({ category: 'Transport', paymentMethod: 'Suica', note: '🌅 To office · Home → Tenjin → Office' })
    expect(spent[1].data.note).toBe('🌆 To home · Office → Tenjin → Home')
    expect(trips[0].data.expenseId).toBe(spent[0].id)
    expect(ops.at(-1)).toMatchObject({
      op: 'update', name: 'profile', id: 'settings', data: { 'commute.doneThrough': '2026-06-04' },
    })
  })

  it('does nothing while off, for old settings, when asked to ask, or before everything loads', () => {
    for (const commute of [null, { ...ON, enabled: false }, { enabled: true, auto: true, fare: 280 }, { ...ON, autoAdd: false }]) {
      state.commute = commute
      renderPage(<CommuteAutoAdd />)
    }
    state.commute = ON
    state.loading = true
    renderPage(<CommuteAutoAdd />)
    expect(queueOps).not.toHaveBeenCalled()
  })

  it('records a day a pass covers without spending it again', () => {
    state.commute = { ...ON, doneThrough: '2026-06-03' }
    state.records.commutePasses = [{ id: 'p', startDate: new Date(2026, 5, 1), endDate: new Date(2026, 5, 30) }]
    renderPage(<CommuteAutoAdd />)
    expect(written().map((o) => o.name)).toEqual(['commuteTrips', 'commuteTrips', 'profile'])
  })
})

describe('Home asking first', () => {
  const ASK = { ...ON, autoAdd: false }

  it('adds the days left on and skips the one tapped off', () => {
    state.commute = ASK
    renderPage(<CommuteDue />)
    expect(queueOps).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Wed 3 Jun' }))
    fireEvent.click(screen.getByRole('button', { name: /Add 1 day · .561/ }))
    const ops = written()
    expect(ops.filter((o) => o.name === 'commuteTrips').map((o) => o.data.dateKey)).toEqual(['2026-06-04', '2026-06-04'])
    expect(ops.at(-1).data).toEqual({ 'commute.doneThrough': '2026-06-04' })
    expect(screen.queryByRole('region', { name: 'Commute to add' })).toBeNull()
  })

  it('lets a whole day go with No', () => {
    state.commute = { ...ASK, doneThrough: '2026-06-03' }
    renderPage(<CommuteDue />)
    expect(screen.getByText('Did you travel on Thu 4 Jun?')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'No' }))
    expect(written()).toEqual([
      { op: 'update', name: 'profile', id: 'settings', data: { 'commute.doneThrough': '2026-06-04' } },
    ])
  })

  it('keeps asking when the save could not be queued', () => {
    state.commute = { ...ASK, doneThrough: '2026-06-03' }
    queueOps.mockImplementationOnce(() => {
      throw new Error('Nothing to save.')
    })
    renderPage(<CommuteDue />)
    fireEvent.click(screen.getByRole('button', { name: /Yes, add/ }))
    fireEvent.click(screen.getByRole('button', { name: /Yes, add/ }))
    expect(queueOps).toHaveBeenCalledTimes(2)
  })
})
