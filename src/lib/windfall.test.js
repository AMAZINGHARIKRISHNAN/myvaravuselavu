import { describe, it, expect } from 'vitest'
import { windfallProfit, splitWindfalls, windfallKind, saveWindfallOps, deleteWindfallOps } from './windfall'

describe('windfallProfit', () => {
  it('is the whole payout when none of it was your money', () => {
    // Cancelling a Pasmo the office had effectively funded: pure gain.
    expect(windfallProfit({ received: 56000, cost: 0 })).toBe(56000)
    expect(windfallProfit({ received: 56000 })).toBe(56000)
  })

  it('nets out when the payout was your own money coming back', () => {
    expect(windfallProfit({ received: 56000, cost: 56000 })).toBe(0)
  })

  it('handles a partial cost basis', () => {
    expect(windfallProfit({ received: 56000, cost: 20000 })).toBe(36000)
  })
})

describe('splitWindfalls', () => {
  it('keeps promised money out of the realized total', () => {
    const out = splitWindfalls([
      { received: 56000, cost: 0, date: new Date('2026-07-20') },
      { received: 3000, cost: 0, status: 'pending', date: new Date('2026-07-21') },
    ])
    expect(out.realized).toBe(56000)
    expect(out.pending).toBe(3000)
    expect(out.realizedCount).toBe(1)
    expect(out.pendingCount).toBe(1)
  })

  it('skips break-even entries entirely', () => {
    const out = splitWindfalls([{ received: 5000, cost: 5000, date: new Date() }])
    expect(out.realizedCount).toBe(0)
  })
})

describe('windfallKind', () => {
  it('adds up profit across entries', () => {
    expect([{ received: 500 }, { received: 1000, cost: 200 }]
      .reduce((s, w) => s + windfallProfit(w), 0)).toBe(1300)
  })

  it('falls back to Other for an unknown kind', () => {
    expect(windfallKind('cardRefund').emoji).toBe('💳')
    expect(windfallKind('nope').key).toBe('other')
  })
})

describe('a windfall keeps the income it booked in step', () => {
  const base = { label: 'Pasmo refund', kind: 'cardRefund', received: 5000, cost: 0, date: new Date(2026, 6, 1) }
  const ids = ['income-id', 'windfall-id']

  it('books income only once the money has landed in an account', () => {
    expect(saveWindfallOps({ ...base, status: 'pending', account: null }).map((o) => o.name)).toEqual(['windfalls'])
    const ops = saveWindfallOps({ ...base, status: 'received', account: 'MUFJ' })
    expect(ops[0].data).toMatchObject({ amount: 5000, account: 'MUFJ', country: 'JP' })
    expect(ops[1].data(ids).incomeId).toBe('income-id')
  })

  it('promised → received into an account books the income in the same commit', () => {
    const previous = { ...base, id: 'w1', status: 'pending', account: null, incomeId: null }
    const ops = saveWindfallOps({ ...base, status: 'received', account: 'MUFJ' }, previous)
    expect(ops.map((o) => [o.op, o.name, o.id])).toEqual([['set', 'income', undefined], ['update', 'windfalls', 'w1']])
    expect(ops[1].data(ids)).toMatchObject({ status: 'received', incomeId: 'income-id' })
  })

  it('an amount or account edit rewrites the booked income, not a second one', () => {
    const previous = { ...base, id: 'w1', status: 'received', account: 'MUFJ', incomeId: 'i1' }
    const ops = saveWindfallOps({ ...base, received: 7000, status: 'received', account: 'Cash' }, previous)
    expect(ops[0]).toMatchObject({ op: 'set', name: 'income', id: 'i1', data: { amount: 7000, account: 'Cash' } })
    expect(ops[1].data(['i1'])).toMatchObject({ incomeId: 'i1', received: 7000 })
  })

  it('going back to promised removes the income', () => {
    const previous = { ...base, id: 'w1', status: 'received', account: 'MUFJ', incomeId: 'i1' }
    expect(saveWindfallOps({ ...base, status: 'pending', account: null }, previous)).toEqual([
      { op: 'delete', name: 'income', id: 'i1' },
      { op: 'update', name: 'windfalls', id: 'w1', data: { ...base, status: 'pending', account: null, incomeId: null } },
    ])
  })

  it('deleting takes the income with it', () => {
    expect(deleteWindfallOps({ id: 'w1', incomeId: 'i1' })).toEqual([
      { op: 'delete', name: 'income', id: 'i1' },
      { op: 'delete', name: 'windfalls', id: 'w1' },
    ])
  })
})
