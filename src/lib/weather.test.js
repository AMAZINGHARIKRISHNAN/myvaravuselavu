// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { cityByName, dailyTemps, monthsBetween } from './weather'

const city = cityByName('Tokyo')
const NOW = Date.parse('2026-12-23T03:00:00Z')

// A fake Open-Meteo: every day in the asked range is 10 °C, or what `temp` says.
function fakeFetch(temp = () => 10) {
  return vi.fn(async (url) => {
    const u = new URL(url)
    let start = u.searchParams.get('start_date')
    let end = u.searchParams.get('end_date')
    if (!start) {
      start = new Date(NOW - 92 * 86_400_000).toISOString().slice(0, 10)
      end = new Date(NOW + 15 * 86_400_000).toISOString().slice(0, 10)
    }
    const time = []
    for (let d = Date.parse(start); d <= Date.parse(end); d += 86_400_000) time.push(new Date(d).toISOString().slice(0, 10))
    return { ok: true, json: async () => ({ daily: { time, temperature_2m_mean: time.map(temp) } }) }
  })
}

beforeEach(() => localStorage.clear())

describe('weather', () => {
  it('lists the months of a range', () => {
    expect(monthsBetween('2026-11-15', '2027-01-02')).toEqual(['2026-11', '2026-12', '2027-01'])
  })

  it('sends only the rounded city and the dates', async () => {
    const fetchFn = fakeFetch()
    await dailyTemps(city, '2026-10-01', '2026-10-31', { fetchFn, now: NOW })
    const url = new URL(fetchFn.mock.calls[0][0])
    expect(url.host).toBe('archive-api.open-meteo.com')
    expect([...url.searchParams.keys()].sort()).toEqual(['daily', 'end_date', 'latitude', 'longitude', 'start_date', 'timezone'])
    expect(url.searchParams.get('latitude')).toBe('35.69')
  })

  it('keeps final months on the phone and does not fetch them again', async () => {
    const fetchFn = fakeFetch()
    const first = await dailyTemps(city, '2026-10-01', '2026-11-30', { fetchFn, now: NOW })
    expect(Object.keys(first)).toHaveLength(61)
    await dailyTemps(city, '2026-10-01', '2026-11-30', { fetchFn, now: NOW })
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  it('uses the forecast for the last weeks and the days ahead', async () => {
    const fetchFn = fakeFetch()
    const temps = await dailyTemps(city, '2026-12-01', '2027-01-07', { fetchFn, now: NOW })
    expect(new URL(fetchFn.mock.calls[0][0]).host).toBe('api.open-meteo.com')
    expect(temps['2026-12-20']).toBe(10)
    expect(temps['2027-01-07']).toBe(10)
    expect(temps['2027-01-08']).toBeUndefined()
  })

  it('returns what it has when the network fails', async () => {
    const fetchFn = vi.fn(async () => {
      throw new Error('offline')
    })
    await expect(dailyTemps(city, '2026-10-01', '2026-12-31', { fetchFn, now: NOW })).resolves.toEqual({})
  })

  it('needs a city', async () => {
    expect(await dailyTemps(null, '2026-10-01', '2026-10-31')).toEqual({})
  })
})
