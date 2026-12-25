// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'

// The entry form's rules, driven through the hook itself: what gets written
// for an edit's date, a draft's currency, a group, and an even split.
const { queueOps, toast, state } = vi.hoisted(() => ({
  queueOps: vi.fn(),
  toast: vi.fn(),
  state: { groups: [] },
}))
const ACCOUNTS = [
  { id: 'a1', label: 'MUFJ', country: 'JP' },
  { id: 'a2', label: 'ICICI', country: 'IN' },
]
vi.mock('../../lib/firestore', () => ({ queueOps }))
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }))
vi.mock('../../hooks/useSettings', () => ({ useSettings: () => ({ settings: { accounts: ACCOUNTS } }) }))
vi.mock('../../hooks/useCollection', () => ({
  useCollection: (name) => ({ data: name === 'groups' ? state.groups : [], loading: false }),
}))
vi.mock('../../context/ToastContext', () => ({ useToast: () => ({ toast }) }))

const { useEntryFlow } = await import('./useEntryFlow')

const yen = { amount: 450, category: 'Food', paymentMethod: 'MUFJ', country: 'JP', note: 'Lunch' }
const flow = (initial) => renderHook(() => useEntryFlow({ initial, onClose: vi.fn(), onSaved: vi.fn() }))
const saved = () => queueOps.mock.calls[0][1]

beforeEach(() => {
  vi.resetAllMocks()
  localStorage.clear()
  state.groups = []
  queueOps.mockImplementation(() => ({ ids: ['e1'], done: new Promise(() => {}) }))
})

describe('the date of an edited record', () => {
  const original = new Date(2026, 9, 12, 8, 15)

  // Saving an edit used to rebuild the date from the day alone, so fixing a
  // typo moved a morning coffee to noon — or to the minute it was edited.
  it('keeps the exact original time when the day is unchanged', () => {
    const { result } = flow({ ...yen, id: 'e1', date: original })
    act(() => result.current.handleSave())
    expect(saved()[0].data.date).toEqual(original)
  })

  it('moves to the new day when the day was changed', () => {
    const { result } = flow({ ...yen, id: 'e1', date: original })
    act(() => result.current.setDateStr('2026-10-11'))
    act(() => result.current.handleSave())
    expect(saved()[0].data.date).toEqual(new Date(2026, 9, 11, 12))
  })

  it('refuses a cleared date instead of saving an invalid one', () => {
    const { result } = flow({ ...yen, id: 'e1', date: original })
    act(() => result.current.setDateStr(''))
    act(() => result.current.handleSave())
    expect(queueOps).not.toHaveBeenCalled()
    expect(result.current.error).toMatch(/date/i)
  })
})

describe('the currency of a draft', () => {
  // A quick-add naming an Indian account came in as yen, because the draft's
  // stated country was trusted over the account that paid.
  it('comes from the account that paid', () => {
    const { result } = flow({ amount: 450, category: 'Food', paymentMethod: 'ICICI', country: 'JP' })
    expect(result.current.country).toBe('IN')
    act(() => result.current.handleSave())
    expect(saved()[0].data).toMatchObject({ paymentMethod: 'ICICI', country: 'IN' })
  })

  // UPI then Cash used to carry the rupees over and skip ahead.
  it('asks again when switching from a rupee method to cash', () => {
    const { result } = flow(null)
    act(() => result.current.handleSelectPayment({ label: 'UPI', country: 'IN' }))
    expect(result.current.country).toBe('IN')
    act(() => result.current.handleSelectPayment({ label: 'Cash' }))
    expect(result.current.paymentMethod).toBe('Cash')
    expect(result.current.country).toBe(null)
  })
})

describe('putting an expense into a group', () => {
  const groups = [
    { id: 'g1', name: 'Flat', country: 'JP' },
    { id: 'g2', name: 'Goa trip', country: 'IN' },
  ]

  // The mirror copies the amount as a bare number, so ¥3,000 in a rupee
  // group became ₹3,000 owed.
  it('offers only groups in the expense currency', () => {
    state.groups = groups
    const { result } = flow(yen)
    act(() => result.current.setWhoFor('group'))
    expect(result.current.groupOptions.map((g) => g.id)).toEqual(['g1'])
    expect(result.current.selectedGroup?.id).toBe('g1')
  })

  it('refuses a group when none is in this currency', () => {
    state.groups = [groups[1]]
    const { result } = flow(yen)
    act(() => result.current.setWhoFor('group'))
    expect(result.current.selectedGroup).toBe(null)
    act(() => result.current.handleSave())
    expect(queueOps).not.toHaveBeenCalled()
    expect(result.current.error).toMatch(/None of your groups is in yen/)
  })
})

describe('an even split', () => {
  const twoFriends = (result) => {
    act(() => result.current.addFriendRow())
    act(() => {
      result.current.setFriendField(0, 'name', 'Kenji')
      result.current.setFriendField(1, 'name', 'Aiko')
    })
  }

  // ¥1,000 three ways was 333.33 each: a debt nobody can pay in yen.
  it('splits yen into whole yen, the odd yen staying with you', () => {
    const { result } = flow({ ...yen, amount: 1000 })
    act(() => result.current.setWhoFor('split'))
    twoFriends(result)
    expect(result.current.friendCalcs.map((f) => f.share)).toEqual([333, 333])
    expect(result.current.myPart).toBe(334)
  })

  it('gives the odd yen to the last friend when it is all theirs', () => {
    const { result } = flow({ ...yen, amount: 1000 })
    act(() => result.current.setWhoFor('friend'))
    twoFriends(result)
    act(() => result.current.addFriendRow())
    act(() => result.current.setFriendField(2, 'name', 'Ravi'))
    expect(result.current.friendCalcs.map((f) => f.share)).toEqual([333, 333, 334])
    expect(result.current.myPart).toBe(0)
  })

  it('splits rupees to the paisa', () => {
    const { result } = flow({ amount: 1000, category: 'Food', paymentMethod: 'ICICI', country: 'IN' })
    act(() => result.current.setWhoFor('split'))
    twoFriends(result)
    expect(result.current.friendCalcs.map((f) => f.share)).toEqual([333.33, 333.33])
    expect(result.current.myPart).toBe(333.34)
  })
})
