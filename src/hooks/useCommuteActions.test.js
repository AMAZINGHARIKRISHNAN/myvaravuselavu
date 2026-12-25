// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useCommuteActions } from './useCommuteActions'

const day = new Date(2026, 9, 12, 12)
const payload = { date: day, dateKey: '2026-10-12', leg: 'toOffice', amount: 280, method: 'Pasmo', reimbursable: true }
const pass = { id: 'pass', startDate: new Date(2026, 9, 1), endDate: new Date(2026, 9, 31), cost: 10000 }
const setup = ({ trip = { id: 'trip', expenseId: 'expense' }, covered = false, trips, expenses } = {}) => {
  const queue = vi.fn(() => ['trip-id', 'expense-id'])
  const { result } = renderHook(function useFixture() {
    return useCommuteActions({
      trips: { data: trips ?? (trip ? [trip] : []) },
      passes: { data: covered ? [pass] : [] },
      expenses,
      queue,
    })
  })
  return { ...result.current, queue }
}

describe('commute trip and expense writes', () => {
  it('creates both linked records in one commit, without waiting for the server', () => {
    const { addTripSynced, queue } = setup()
    expect(addTripSynced(payload)).toEqual({ id: 'trip-id' })
    expect(queue).toHaveBeenCalledTimes(1)
    const ops = queue.mock.calls[0][0]
    expect(ops.map((op) => op.name)).toEqual(['commuteTrips', 'expenses'])
    expect(ops[0].data(['trip-id', 'expense-id'])).toMatchObject({ expenseId: 'expense-id', amount: 280, passCovered: false })
    expect(ops[1].data(['trip-id', 'expense-id'])).toMatchObject({ commuteTripId: 'trip-id', amount: 280, country: 'JP' })
  })

  it('does not charge another expense for a pass-covered ride', () => {
    const { addTripSynced, queue } = setup({ covered: true })
    addTripSynced(payload)
    const ops = queue.mock.calls[0][0]
    expect(ops).toHaveLength(1)
    expect(ops[0].data()).toMatchObject({ expenseId: null, passCovered: true })
  })

  it('keeps automatic trip IDs and offsets stable across mixed batches', () => {
    const { tripPairOps } = setup()
    const ops = tripPairOps(payload, '2026-10-12-toOffice', 1)
    expect(ops.map((op) => op.id)).toEqual(['auto-2026-10-12-toOffice', 'cma-2026-10-12-toOffice'])
    expect(ops[0].data(['covered-trip', 'trip', 'expense']).expenseId).toBe('expense')
    expect(ops[1].data(['covered-trip', 'trip', 'expense']).commuteTripId).toBe('trip')
  })

  it('never reuses a calendar id a moved trip still holds', () => {
    // auto-2026-10-12-toOffice was moved to the 14th. Re-marking the 12th must
    // write a NEW trip, not overwrite the moved one (and reset its claim).
    const moved = { id: 'auto-2026-10-12-toOffice', dateKey: '2026-10-14', claimId: 'c1', expenseId: 'cma-2026-10-12-toOffice' }
    const { tripPairOps } = setup({ trips: [moved] })
    const ops = tripPairOps(payload, '2026-10-12-toOffice')
    expect(ops.map((op) => op.id)).toEqual([undefined, undefined])
  })

  it('updates both records atomically, preserving the existing expense ID', () => {
    const { updateTripSynced, queue } = setup()
    updateTripSynced('trip', { ...payload, amount: 350 })
    expect(queue).toHaveBeenCalledTimes(1)
    const ops = queue.mock.calls[0][0]
    expect(ops.map((op) => [op.op, op.name, op.id])).toEqual([
      ['update', 'commuteTrips', 'trip'], ['update', 'expenses', 'expense'],
    ])
    expect(ops[1].data).toMatchObject({ amount: 350, paymentMethod: 'Pasmo', date: day })
  })

  it('removes the expense in the same commit when moving onto a pass', () => {
    const { updateTripSynced, queue } = setup({ covered: true })
    updateTripSynced('trip', payload)
    expect(queue.mock.calls[0][0]).toEqual([
      { op: 'update', name: 'commuteTrips', id: 'trip', data: { ...payload, expenseId: null, passCovered: true } },
      { op: 'delete', name: 'expenses', id: 'expense' },
    ])
  })

  it('creates and links an expense atomically when moving off a pass', () => {
    const { updateTripSynced, queue } = setup({ trip: { id: 'trip', expenseId: null, passCovered: true } })
    updateTripSynced('trip', payload)
    const ops = queue.mock.calls[0][0]
    expect(ops[0].data(['trip', 'new-expense'])).toMatchObject({ expenseId: 'new-expense', passCovered: false })
    expect(ops[1]).toMatchObject({ op: 'set', name: 'expenses', data: { commuteTripId: 'trip', amount: 280 } })
  })

  it('surfaces a write that could not be queued instead of swallowing it', () => {
    const { updateTripSynced, queue } = setup()
    queue.mockImplementationOnce(() => {
      throw new Error('Too many changes')
    })
    expect(() => updateTripSynced('trip', payload)).toThrow('Too many changes')
    expect(queue).toHaveBeenCalledTimes(1)
  })

  it('repairs a missing mirror using its original ID', () => {
    const { updateTripSynced, queue } = setup({ expenses: { loading: false, data: [] } })
    updateTripSynced('trip', payload)
    expect(queue.mock.calls[0][0][1]).toMatchObject({ op: 'set', name: 'expenses', id: 'expense', data: { commuteTripId: 'trip' } })
  })

  it('refuses to recreate a trip that has disappeared', () => {
    const { updateTripSynced, queue } = setup({ trip: null })
    expect(() => updateTripSynced('trip', payload)).toThrow('no longer available')
    expect(queue).not.toHaveBeenCalled()
  })

  it('deletes the trip and its money together', () => {
    const { removeTripSynced, queue } = setup()
    removeTripSynced('trip')
    expect(queue.mock.calls[0][0]).toEqual([
      { op: 'delete', name: 'commuteTrips', id: 'trip' },
      { op: 'delete', name: 'expenses', id: 'expense' },
    ])
  })

  it('adding a pass takes back the fares of trips it covers, in the same commit', () => {
    const trip = { id: 'trip', date: day, dateKey: '2026-10-12', leg: 'toOffice', amount: 280, expenseId: 'expense' }
    const { addPassSynced, queue } = setup({ trip })
    addPassSynced({ ...pass, id: undefined, label: 'Oct pass', paidFrom: 'MUFJ' })
    const ops = queue.mock.calls[0][0]
    expect(ops.map((o) => [o.op, o.name, o.id])).toEqual([
      ['set', 'commutePasses', undefined],
      ['set', 'expenses', undefined],
      ['update', 'commuteTrips', 'trip'],
      ['delete', 'expenses', 'expense'],
    ])
  })
})
