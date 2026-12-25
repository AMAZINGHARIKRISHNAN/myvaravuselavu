// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'

// Saving without waiting for the server: the write layer and the outbox.
//
// Firestore is replaced by a fake whose commits stay unanswered until a test
// settles them, which is what a phone with no signal looks like.

let autoIds = 0
let batches = []
let serverDocs = new Map()

class FakeTimestamp {
  constructor(seconds, nanoseconds) {
    this.seconds = seconds
    this.nanoseconds = nanoseconds
  }
  toMillis() {
    return this.seconds * 1000 + this.nanoseconds / 1e6
  }
  static now() {
    return new FakeTimestamp(1_800_000_000, 0)
  }
}

function makeBatch() {
  const b = { calls: [] }
  b.promise = new Promise((resolve, reject) => {
    b.resolve = resolve
    b.reject = reject
  })
  b.set = (ref, data) => b.calls.push({ type: 'set', ref, data })
  b.update = (ref, data) => b.calls.push({ type: 'update', ref, data })
  b.delete = (ref) => b.calls.push({ type: 'delete', ref })
  b.commit = () => b.promise
  return b
}

let snapshotHandler = null

vi.mock('./firebase', () => ({ db: {} }))
vi.mock('firebase/firestore', () => ({
  collection: (_db, ...path) => ({ path: path.join('/') }),
  doc: (parent, ...rest) =>
    rest.length === 0
      ? { id: `auto-${++autoIds}`, path: `${parent.path}/auto-${autoIds}` }
      : { id: rest[rest.length - 1], path: rest.join('/') },
  writeBatch: () => {
    const b = makeBatch()
    batches.push(b)
    return b
  },
  Timestamp: FakeTimestamp,
  waitForPendingWrites: vi.fn(async () => {}),
  getDocFromServer: vi.fn(async (ref) => {
    const data = serverDocs.get(ref.path)
    return { exists: () => !!data, data: () => data }
  }),
  onSnapshot: vi.fn((_q, _opts, next) => {
    snapshotHandler = next
    return () => {}
  }),
  query: (...a) => ({ a }),
  orderBy: () => ({}),
  addDoc: vi.fn(),
  updateDoc: vi.fn(),
  deleteDoc: vi.fn(),
  setDoc: vi.fn(),
  getDoc: vi.fn(),
  getDocs: vi.fn(),
}))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }))

const { queueOps, sendQueued, confirmEarlierSaves, subscribeToCollection, deleteRecord } = await import('./firestore')
const outbox = await import('./outbox')
const { pendingIdsFor } = await import('./syncStatus')
const { useQueuedSave } = await import('../hooks/useQueuedSave')

const flush = () => new Promise((r) => setTimeout(r, 0))
const lastBatch = () => batches[batches.length - 1]

beforeEach(() => {
  autoIds = 0
  batches = []
  serverDocs = new Map()
  outbox.resetOutbox()
})

describe('queueOps', () => {
  it('returns at once, before the server has answered', () => {
    const { ids, done } = queueOps('u1', [{ op: 'set', name: 'expenses', data: { amount: 500, date: 'd' } }])
    expect(ids).toEqual(['auto-1'])
    expect(done).toBeInstanceOf(Promise)
    expect(outbox.outboxItems()).toHaveLength(1)
    expect(outbox.outboxItems()[0]).toMatchObject({ status: 'pending', uid: 'u1' })
  })

  it('forgets the save once the server confirms it', async () => {
    const { done } = queueOps('u1', [{ op: 'set', name: 'expenses', data: { amount: 500, date: 'd' } }])
    lastBatch().resolve()
    expect(await done).toEqual({ ok: true })
    expect(outbox.outboxItems()).toHaveLength(0)
  })

  it('keeps linked records in one commit, joined by ids decided up front', () => {
    queueOps('u1', [
      { op: 'set', name: 'expenses', data: { amount: 5000, date: 'd' } },
      { op: 'set', name: 'friendPurchases', data: (ids) => ({ expenseId: ids[0], date: 'd' }) },
    ])
    expect(batches).toHaveLength(1)
    const [expense, friend] = lastBatch().calls
    expect(friend.data.expenseId).toBe(expense.ref.id)
  })

  it('refuses more than one commit can hold, before writing anything', () => {
    const ops = Array.from({ length: 501 }, () => ({ op: 'set', name: 'expenses', data: { date: 'd' } }))
    expect(() => queueOps('u1', ops)).toThrow(/Too many changes/)
    expect(batches).toHaveLength(0)
    expect(outbox.outboxItems()).toHaveLength(0)
  })
})

describe('a write the server refuses', () => {
  it('is kept as failed, with the reason in plain words', async () => {
    const { done } = queueOps('u1', [{ op: 'set', name: 'expenses', data: { amount: 500, date: 'd' } }], { label: '¥500 · Food' })
    lastBatch().reject(Object.assign(new Error('denied'), { code: 'permission-denied' }))
    const result = await done
    expect(result.ok).toBe(false)
    const [item] = outbox.outboxItems()
    expect(item).toMatchObject({ status: 'failed', label: '¥500 · Food' })
    expect(item.error).toMatch(/refused/)
  })

  it('is sent again with the same ids and data, so a retry cannot duplicate it', async () => {
    const { done } = queueOps('u1', [{ op: 'set', name: 'expenses', data: { amount: 500, date: new Date(2026, 10, 1) } }])
    const first = lastBatch()
    first.reject(Object.assign(new Error('quota'), { code: 'resource-exhausted' }))
    await done
    const [item] = outbox.outboxItems()

    const retry = sendQueued(item.key)
    const second = lastBatch()
    expect(second).not.toBe(first)
    expect(second.calls[0].ref.path).toBe(first.calls[0].ref.path)
    expect(second.calls[0].data.amount).toBe(500)
    expect(second.calls[0].data.date).toEqual(new Date(2026, 10, 1))
    expect(second.calls[0].data.createdAt.toMillis()).toBe(first.calls[0].data.createdAt.toMillis())
    expect(outbox.outboxItems()[0].status).toBe('pending')

    second.resolve()
    expect(await retry).toEqual({ ok: true })
    expect(outbox.outboxItems()).toHaveLength(0)
  })
})

describe('saves left waiting when the app was closed', () => {
  // A previous session's item: in the outbox, but no live promise for it.
  const leftover = (updatedAtSeconds = 1_800_000_000) => {
    outbox.putItem({
      key: 'old-1',
      uid: 'u1',
      label: '¥500 · Food',
      at: 0,
      status: 'pending',
      error: null,
      raw: false,
      ops: outbox.encode([
        { op: 'set', name: 'expenses', id: 'e9', data: { amount: 500, updatedAt: new FakeTimestamp(updatedAtSeconds, 0) } },
      ]),
    })
  }

  it('are cleared once the server has them', async () => {
    leftover()
    serverDocs.set('users/u1/expenses/e9', { amount: 500, updatedAt: new FakeTimestamp(1_800_000_000, 0) })
    await confirmEarlierSaves('u1')
    expect(outbox.outboxItems()).toHaveLength(0)
  })

  it('are marked failed when the server does not have them', async () => {
    leftover()
    await confirmEarlierSaves('u1')
    expect(outbox.outboxItems()[0]).toMatchObject({ status: 'failed' })
  })

  it('are left alone while a send from this session is still running', async () => {
    queueOps('u1', [{ op: 'set', name: 'expenses', data: { amount: 1, date: 'd' } }])
    await confirmEarlierSaves('u1')
    expect(outbox.outboxItems()[0].status).toBe('pending')
  })
})

describe('the outbox on the phone', () => {
  it('rebuilds Dates and Timestamps exactly', () => {
    const value = { when: new Date(2026, 0, 2), at: new FakeTimestamp(10, 5), list: [1, 'a', null] }
    const back = outbox.decode(JSON.parse(JSON.stringify(outbox.encode(value))), (s, n) => new FakeTimestamp(s, n))
    expect(back.when).toEqual(value.when)
    expect(back.at.toMillis()).toBe(value.at.toMillis())
    expect(back.list).toEqual([1, 'a', null])
  })

  it('is written to localStorage so it survives closing the app', () => {
    queueOps('u1', [{ op: 'set', name: 'expenses', data: { amount: 7, date: 'd' } }])
    const stored = JSON.parse(localStorage.getItem('mvs-outbox-v1'))
    expect(stored).toHaveLength(1)
    expect(stored[0].status).toBe('pending')
  })

  // One receipt photo over the storage limit used to leave every other waiting
  // save unremembered too.
  it('still remembers the small saves when one is too big for storage', () => {
    const real = Storage.prototype.setItem
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
      if (value.length > 5000) throw new Error('QuotaExceededError')
      return real.call(this, key, value)
    })
    try {
      queueOps('u1', [{ op: 'set', name: 'expenses', data: { amount: 5, date: 'd' } }], { label: 'small' })
      queueOps('u1', [{ op: 'set', name: 'officeReimbursements', data: { photo: 'x'.repeat(9000) } }], { label: 'photo' })
      const stored = JSON.parse(localStorage.getItem('mvs-outbox-v1'))
      expect(stored.map((i) => i.label)).toEqual(['small'])
      // The big one is still being sent; only its copy in storage is missing.
      expect(outbox.outboxItems()).toHaveLength(2)
      expect(batches).toHaveLength(2)
    } finally {
      full.mockRestore()
    }
  })
})

describe('useQueuedSave', () => {
  it('hands over one save per form, however fast the taps', () => {
    const { result } = renderHook(() => useQueuedSave())
    const ops = [{ op: 'set', name: 'expenses', data: { amount: 1, date: 'd' } }]
    const first = result.current(ops)
    const second = result.current(ops)
    expect(first.ids).toEqual(['auto-1'])
    expect(second).toBeNull()
    expect(batches).toHaveLength(1)
  })
})

describe("Firebase's pending-writes flag", () => {
  const snap = (docs, changes) => ({
    docs: docs.map(([id, pending]) => ({ id, data: () => ({ amount: 1 }), metadata: { hasPendingWrites: pending } })),
    docChanges: () => changes,
  })

  it('marks waiting records and clears the mark without re-sending the data', async () => {
    const onData = vi.fn()
    subscribeToCollection('u1', 'expenses', { onData })
    snapshotHandler(snap([['a', true], ['b', false]], [{}, {}]))
    expect(onData).toHaveBeenCalledTimes(1)
    expect([...pendingIdsFor('expenses')]).toEqual(['a'])

    // The server confirmed 'a': only the flag changed.
    snapshotHandler(snap([['a', false], ['b', false]], []))
    expect(onData).toHaveBeenCalledTimes(1)
    expect(pendingIdsFor('expenses').size).toBe(0)
    await flush()
  })
})

// Add something with no signal, delete it, relaunch: the add's outbox item used
// to be checked against the server, found missing — because it was deleted —
// and shown as a failed save, whose "Try again" brought the record back.
describe('a record deleted on the phone before its save reached the server', () => {
  it('is not reported as a failed save after a relaunch', async () => {
    outbox.putItem({
      key: 'old-2',
      uid: 'u1',
      label: '¥500 · Food',
      at: 0,
      status: 'pending',
      error: null,
      raw: false,
      ops: outbox.encode([
        { op: 'set', name: 'expenses', id: 'e7', data: { amount: 500, updatedAt: new FakeTimestamp(1_800_000_000, 0) } },
      ]),
    })
    deleteRecord('u1', 'expenses', 'e7')
    await confirmEarlierSaves('u1')
    expect(outbox.outboxItems()).toHaveLength(0)
  })

  it('is not written back by a retry of a save that also held something else', async () => {
    const { ids, done } = queueOps('u1', [
      { op: 'set', name: 'expenses', data: { amount: 5000, date: 'd' } },
      { op: 'set', name: 'friendPurchases', data: { cost: 5000, date: 'd' } },
    ])
    lastBatch().reject(Object.assign(new Error('quota'), { code: 'resource-exhausted' }))
    await done
    deleteRecord('u1', 'expenses', ids[0])
    const [item] = outbox.outboxItems()
    sendQueued(item.key)
    expect(lastBatch().calls.map((c) => c.ref.path)).toEqual([`users/u1/friendPurchases/${ids[1]}`])
  })

  it('drops the save entirely when nothing else was in it', async () => {
    const { ids, done } = queueOps('u1', [{ op: 'set', name: 'expenses', data: { amount: 500, date: 'd' } }])
    lastBatch().reject(Object.assign(new Error('quota'), { code: 'resource-exhausted' }))
    await done
    deleteRecord('u1', 'expenses', ids[0])
    expect(outbox.outboxItems()).toHaveLength(0)
  })
})
