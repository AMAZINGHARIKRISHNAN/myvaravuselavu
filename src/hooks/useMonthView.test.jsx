// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useMonthView } from './useMonthView'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 31, 23, 59))
})
afterEach(() => vi.useRealTimers())
const wake = () => act(() => document.dispatchEvent(new Event('visibilitychange')))

describe('fresh monthly views preserve access to history', () => {
  it('rolls the default month across a year boundary when the app wakes', () => {
    const { result } = renderHook(() => useMonthView())
    expect(result.current.monthKey).toBe('2026-12')
    vi.setSystemTime(new Date(2027, 0, 1, 9))
    wake()
    expect(result.current.monthKey).toBe('2027-01')
    expect(result.current.range.start.getDate()).toBe(1)
    expect(result.current.range.end.getDate()).toBe(31)
  })
  it('keeps a deliberately selected old month until reset', () => {
    const { result } = renderHook(() => useMonthView())
    act(() => result.current.selectMonth('2026-09'))
    vi.setSystemTime(new Date(2027, 0, 1, 9))
    wake()
    expect(result.current.monthKey).toBe('2026-09')
    act(() => result.current.resetMonth())
    expect(result.current.monthKey).toBe('2027-01')
  })
  it('allows all dates, then returns to the current month', () => {
    const { result } = renderHook(() => useMonthView())
    act(() => result.current.selectMonth('all'))
    expect(result.current.range).toBeUndefined()
    act(() => result.current.resetMonth())
    expect(result.current.monthKey).toBe('2026-12')
  })
  it('ignores empty or invalid month input and includes the final millisecond', () => {
    const { result } = renderHook(() => useMonthView())
    act(() => { result.current.selectMonth(''); result.current.selectMonth('2026-13') })
    expect(result.current.monthKey).toBe('2026-12')
    expect(result.current.range.end.getMilliseconds()).toBe(999)
  })
})
