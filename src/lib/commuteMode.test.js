import { describe, expect, it } from 'vitest'
import {
  commuteInMenu, commuteStatus, commuteSwitchedOn, dueCommuteDays, legFare, parseRoute, routeText,
} from './commuteMode'

// June 2026: the 1st is a Monday, and there are no public holidays.
const on = { enabled: true, startDate: '2026-06-01', endDate: null, perDay: 560, doneThrough: null }
const at = (d, h = 12) => new Date(2026, 5, d, h)

describe('the switch', () => {
  it('is off for settings saved before it existed', () => {
    expect(commuteSwitchedOn({ enabled: true, fare: 280, auto: true })).toBe(false)
    expect(commuteStatus({ enabled: true, fare: 280 }, at(3))).toBe('off')
    expect(dueCommuteDays({ enabled: true, fare: 280, auto: true }, [], at(3))).toEqual([])
    expect(commuteSwitchedOn(undefined)).toBe(false)
  })

  it('follows the two dates, both days included', () => {
    const cfg = { ...on, startDate: '2026-06-03', endDate: '2026-06-10' }
    expect(commuteStatus(cfg, at(2, 23))).toBe('soon')
    expect(commuteStatus(cfg, at(3, 0))).toBe('on')
    expect(commuteStatus(cfg, at(10, 23))).toBe('on')
    expect(commuteStatus(cfg, at(11, 0))).toBe('ended')
    expect(commuteStatus({ ...cfg, endDate: null }, new Date(2030, 1, 1))).toBe('on')
    expect(commuteInMenu(cfg, at(2))).toBe(true)
    expect(commuteInMenu(cfg, at(11))).toBe(false)
    expect(commuteInMenu({ ...cfg, enabled: false }, at(5))).toBe(false)
  })
})

describe('days that are due', () => {
  it('is every working day up to today', () => {
    expect(dueCommuteDays(on, [], at(8))).toEqual([
      '2026-06-01', '2026-06-02', '2026-06-03', '2026-06-04', '2026-06-05', '2026-06-08',
    ])
  })

  it('never goes past the end date or into the future', () => {
    expect(dueCommuteDays({ ...on, endDate: '2026-06-02' }, [], at(20))).toEqual(['2026-06-01', '2026-06-02'])
    expect(dueCommuteDays({ ...on, startDate: '2026-06-15' }, [], at(8))).toEqual([])
  })

  it('skips holidays, days already dealt with and days logged by hand', () => {
    // 11 Feb 2026 is National Foundation Day, a Wednesday.
    const feb = { ...on, startDate: '2026-02-10' }
    expect(dueCommuteDays(feb, [], new Date(2026, 1, 12, 9))).toEqual(['2026-02-10', '2026-02-12'])
    expect(dueCommuteDays({ ...on, doneThrough: '2026-06-03' }, [], at(5))).toEqual(['2026-06-04', '2026-06-05'])
    const trips = [
      { dateKey: '2026-06-01', leg: 'toOffice' },
      { dateKey: '2026-06-02', leg: 'other' }, // a personal outing is not a commute
    ]
    expect(dueCommuteDays(on, trips, at(2))).toEqual(['2026-06-02'])
  })

  it('runs only on the chosen weekdays', () => {
    expect(dueCommuteDays({ ...on, days: [2, 4] }, [], at(7))).toEqual(['2026-06-02', '2026-06-04'])
  })

  it('does not reach back further than a year', () => {
    expect(dueCommuteDays({ ...on, startDate: '2016-06-01' }, [], at(5)).length).toBeLessThan(263)
  })
})

describe('a day split into two trips', () => {
  it('always adds up to the day, in whole yen', () => {
    for (const perDay of [560, 561, 1]) {
      expect(legFare({ perDay }, 'toOffice') + legFare({ perDay }, 'toHome')).toBe(perDay)
      expect(Number.isInteger(legFare({ perDay }, 'toOffice'))).toBe(true)
    }
    expect(legFare({ fare: 280 }, 'toHome')).toBe(280)
  })

  it('reads the route backwards on the way home', () => {
    expect(routeText(['A', 'B', 'C'])).toBe('A → B → C')
    expect(routeText(['A', 'B', 'C'], 'toHome')).toBe('C → B → A')
    expect(routeText()).toBe('')
  })
})

describe('reading a route typed in short', () => {
  const stops = (t) => parseRoute(t).stops

  it('understands the usual ways of writing one', () => {
    const want = ['Meinohama', 'Tenjin', 'Hakata']
    for (const text of [
      'meinohama > tenjin > hakata', 'Meinohama→Tenjin→Hakata', 'meinohama to tenjin to hakata',
      'meinohama, tenjin, hakata', 'meinohama - tenjin - hakata', 'meinohama tenjin hakata',
      'meinohama to hakata via tenjin',
    ]) expect(stops(text), text).toEqual(want)
    expect(stops('姪浜から天神、博多まで')).toEqual(['姪浜', '天神', '博多'])
  })

  it('keeps two-word and hyphenated names whole', () => {
    expect(stops('shin osaka kyoto')).toEqual(['Shin Osaka', 'Kyoto'])
    expect(stops('Shin-Osaka > Kyoto')).toEqual(['Shin-Osaka', 'Kyoto'])
    expect(stops('airport terminal 2 > office')).toEqual(['Airport Terminal 2', 'Office'])
  })

  it('takes one number as the cost of a day', () => {
    expect(parseRoute('home > office 560')).toEqual({ stops: ['Home', 'Office'], perDay: 560, method: null })
    expect(parseRoute('home > office ¥1,120/day pasmo')).toEqual({ stops: ['Home', 'Office'], perDay: 1120, method: 'Pasmo' })
    expect(parseRoute('home > office ５６０円').perDay).toBe(560)
  })

  it('adds up the fare of each ride, there and back', () => {
    expect(parseRoute('meinohama 260 tenjin 210 hakata')).toEqual({
      stops: ['Meinohama', 'Tenjin', 'Hakata'], perDay: 940, method: null,
    })
    expect(parseRoute('meinohama > tenjin 260 > hakata 210').perDay).toBe(940)
  })

  it('has nothing to say about nothing', () => {
    expect(parseRoute('')).toEqual({ stops: [], perDay: null, method: null })
    expect(parseRoute(null).stops).toEqual([])
    expect(stops('home')).toEqual(['Home'])
  })
})
