import { describe, it, expect } from 'vitest'
import { isSettled } from './friendLedger'

// An equal split of ¥1,000 three ways is ¥333 each, and the rupee one is
// ₹333.33 — a debt repaid to the last unit must read as settled, never as
// "₹0.004 still owed" because of how the sum was rounded.
describe('isSettled', () => {
  it('is settled once the smallest unit is covered', () => {
    expect(isSettled({ due: 333, received: 333 })).toBe(true)
    expect(isSettled({ due: 333.33, received: 333.33, country: 'IN' })).toBe(true)
    expect(isSettled({ due: 0.1 + 0.2, received: 0.3, country: 'IN' })).toBe(true)
  })

  it('is not settled while a whole yen or a paisa is owed', () => {
    expect(isSettled({ due: 1000, received: 999 })).toBe(false)
    expect(isSettled({ due: 333.34, received: 333.33, country: 'IN' })).toBe(false)
  })

  it('treats a part-yen shortfall on a yen debt as settled', () => {
    expect(isSettled({ due: 333.33, received: 333 })).toBe(true)
  })

  it('honours a debt closed by hand', () => {
    expect(isSettled({ due: 1000, received: 0, closed: true })).toBe(true)
  })

  it('reads an old record with no figures as settled', () => {
    expect(isSettled({})).toBe(true)
  })
})
