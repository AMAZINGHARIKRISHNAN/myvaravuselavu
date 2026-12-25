import { describe, it, expect } from 'vitest'
import { startOfDay } from './format'

describe('startOfDay', () => {
  it('pulls a late-evening reconcile point back to midnight of that day', () => {
    const d = startOfDay(new Date(2026, 6, 30, 23, 50))
    expect(d.getHours()).toBe(0)
    expect(d.getDate()).toBe(30)
  })

  it('lets a record stamped 12:00 AM count against an anchor set later that day', () => {
    const anchor = startOfDay(new Date(2026, 6, 30, 23, 50))
    const record = new Date(2026, 6, 30, 0, 0)
    expect(record >= anchor).toBe(true)
  })

  it('still excludes the day before', () => {
    const anchor = startOfDay(new Date(2026, 6, 30, 12))
    expect(new Date(2026, 6, 29, 23, 59) >= anchor).toBe(false)
  })
})

import { toDateTimeInputValue, parseDateTimeInput } from './format'

describe('datetime-local helpers', () => {
  it('formats a Date as local YYYY-MM-DDTHH:mm', () => {
    // Local time, so build the Date locally and compare against local parts.
    const d = new Date(2026, 6, 27, 9, 5) // 27 Jul 2026, 09:05
    expect(toDateTimeInputValue(d)).toBe('2026-07-27T09:05')
  })

  it('round-trips through parse without drifting', () => {
    const d = new Date(2026, 6, 27, 18, 42)
    const back = parseDateTimeInput(toDateTimeInputValue(d))
    expect(back.getFullYear()).toBe(2026)
    expect(back.getMonth()).toBe(6)
    expect(back.getDate()).toBe(27)
    expect(back.getHours()).toBe(18)
    expect(back.getMinutes()).toBe(42)
  })

  it('falls back to a date-only string with no time part', () => {
    const back = parseDateTimeInput('2026-07-27')
    expect(back.getFullYear()).toBe(2026)
    expect(back.getMonth()).toBe(6)
    expect(back.getDate()).toBe(27)
  })

  it('is null rather than an Invalid Date for nonsense', () => {
    expect(parseDateTimeInput('2026-xx-01T10:00')).toBeNull()
  })
})

import { parseDateInput, dateFromInput } from './format'

// A cleared date input is ''. It used to parse to an Invalid Date, which the
// forms wrote anyway: success toast, then a record the server refused for ever.
describe('parseDateInput', () => {
  it('reads a past day at noon', () => {
    const d = parseDateInput('2026-07-27')
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()]).toEqual([2026, 6, 27, 12])
  })

  it('is null for a cleared or malformed input', () => {
    expect(parseDateInput('')).toBeNull()
    expect(parseDateInput(undefined)).toBeNull()
    expect(parseDateInput(null)).toBeNull()
    expect(parseDateInput('27/07/2026')).toBeNull()
    expect(parseDateInput('2026-07')).toBeNull()
  })

  it('refuses a day the month does not have instead of rolling over', () => {
    expect(parseDateInput('2026-02-31')).toBeNull()
  })
})

// Editing a record must not move it in time. Card anchors and cash counts
// compare exact moments, so a note fixed on last Tuesday's 08:15 coffee used to
// become a noon coffee — and land on the other side of a reconcile point.
describe('dateFromInput', () => {
  it('keeps the original moment when the day was not changed', () => {
    const original = new Date(2026, 6, 21, 8, 15)
    expect(dateFromInput('2026-07-21', original)).toBe(original)
  })

  it('keeps a Firestore Timestamp exactly as it was', () => {
    const at = new Date(2026, 6, 21, 8, 15)
    const ts = { toDate: () => at, seconds: at.getTime() / 1000, nanoseconds: 0 }
    expect(dateFromInput('2026-07-21', ts)).toBe(ts)
  })

  it('parses a day that was changed', () => {
    const d = dateFromInput('2026-07-22', new Date(2026, 6, 21, 8, 15))
    expect([d.getDate(), d.getHours()]).toEqual([22, 12])
  })

  it('parses as usual with nothing to keep, and refuses a cleared input', () => {
    expect(dateFromInput('2026-07-22').getDate()).toBe(22)
    expect(dateFromInput('', new Date(2026, 6, 21, 8, 15))).toBeNull()
  })
})
