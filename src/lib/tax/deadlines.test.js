import { describe, it, expect } from 'vitest'
import { daysLeft, deadlineRecord, deadlinesIcs, leftText, mergeDeadlines, nextDeadline, paydayDeadline, seedDeadlines, urgency } from './deadlines'

describe('tax deadlines', () => {
  it('seeds the dates of one tax year, some in the next calendar year', () => {
    const list = seedDeadlines(2026)
    const day = (key) => list.find((d) => d.key === key).date
    expect(day('check')).toBe('2026-10-01')
    expect(day('safe')).toBe('2026-12-20')
    expect(day('last')).toBe('2026-12-31')
    expect(day('correction')).toBe('2027-01-07')
    expect(list.find((d) => d.key === 'correction').time).toBe('18:00')
    expect(day('certificate')).toBe('2027-01-22')
    expect(day('return')).toBe('2027-03-15')
    expect(day('resident')).toBe('2027-06-01')
  })

  it('moves a tax return deadline off a weekend', () => {
    // 15 March 2026 is a Sunday.
    expect(seedDeadlines(2025).find((d) => d.key === 'return').date).toBe('2026-03-16')
  })

  it('counts days left and colours by urgency', () => {
    const d = { date: '2026-12-31', done: false }
    expect(daysLeft('2026-12-31', '2026-12-26')).toBe(5)
    expect(urgency(d, '2026-12-26')).toBe('urgent')
    expect(urgency(d, '2026-12-10')).toBe('soon')
    expect(urgency(d, '2026-10-01')).toBe('later')
    expect(urgency(d, '2027-01-02')).toBe('late')
    expect(urgency({ ...d, done: true }, '2027-01-02')).toBe('done')
    expect(leftText(d, '2026-12-31')).toBe('Today')
    expect(leftText(d, '2026-12-30')).toBe('1 day left')
    expect(leftText(d, '2027-01-02')).toBe('2 days ago')
  })

  it('puts saved changes on top of the seeds and adds your own', () => {
    const saved = [
      { id: '2026-form', year: 2026, on: '2026-11-12', done: false },
      { id: '2026-safe', year: 2026, done: true },
      { id: '2026-check', year: 2026, hidden: true },
      { id: 'mine1', year: 2026, custom: true, on: '2026-11-30', title: 'Ask the bank for a receipt' },
      { id: 'other', year: 2025, custom: true, on: '2025-11-30', title: 'Old' },
    ]
    const list = mergeDeadlines(2026, saved, { today: '2026-11-01' })
    expect(list.find((d) => d.id === '2026-form')).toMatchObject({ date: '2026-11-12', edited: true })
    expect(list.find((d) => d.id === '2026-safe').done).toBe(true)
    expect(list.some((d) => d.id === '2026-check')).toBe(false)
    expect(list.find((d) => d.id === 'mine1')).toMatchObject({ custom: true, title: 'Ask the bank for a receipt' })
    expect(list.some((d) => d.id === 'other')).toBe(false)
    expect(list.map((d) => d.date)).toEqual([...list.map((d) => d.date)].sort())
  })

  it('adds the next payday while the year is running', () => {
    expect(paydayDeadline(2026, 25, '2026-11-10').date).toBe('2026-11-25')
    expect(paydayDeadline(2026, 25, '2026-11-26').date).toBe('2026-12-25')
    expect(paydayDeadline(2026, 31, '2026-02-10').date).toBe('2026-02-28')
    expect(paydayDeadline(2026, 25, '2026-12-26')).toBeNull()
    expect(paydayDeadline(2026, 25, '2027-01-05')).toBeNull()
    expect(paydayDeadline(2026, null, '2026-11-10')).toBeNull()
  })

  it('picks the next one not done', () => {
    const list = mergeDeadlines(2026, [{ id: '2026-safe', year: 2026, done: true }], { today: '2026-12-21' })
    expect(nextDeadline(list, '2026-12-21').key).toBe('last')
  })

  it('writes a calendar file with one all-day event per open date', () => {
    const list = mergeDeadlines(2026, [{ id: '2026-safe', year: 2026, done: true }], { today: '2026-12-01' })
    const ics = deadlinesIcs(list, { stamp: new Date('2026-12-01T00:00:00Z') })
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true)
    expect(ics).toContain('DTSTART;VALUE=DATE:20261231')
    expect(ics).toContain('DTEND;VALUE=DATE:20270101')
    expect(ics).toContain('SUMMARY:Tax: Company correction deadline (18:00)')
    expect(ics).not.toContain('20261220')
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(list.filter((d) => !d.done).length)
  })

  it('saves only what changed for a seeded date', () => {
    const seed = seedDeadlines(2026)[0]
    expect(deadlineRecord(seed, { done: true })).toEqual({ year: 2026, done: true, on: seed.date })
    expect(deadlineRecord({ year: 2026 }, { custom: true, title: '  Call the bank  ', date: '2026-11-03' })).toEqual({ year: 2026, done: false, on: '2026-11-03', custom: true, title: 'Call the bank', detail: '' })
  })
})
