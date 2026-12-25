// Daily mean temperature for the city the house is in, from Open-Meteo.
//
// Free, no key, no account. The only thing sent is the city's rounded
// coordinates and a date range: never a bill, an amount or a name. The city is
// picked from a short list, so there is no way to send a street address.
//
// Past months are kept on the phone once they are final (they never change);
// the recent weeks and the 16-day forecast are fetched again after a few hours.

export const CITIES = [
  { name: 'Sapporo', lat: 43.06, lon: 141.35 },
  { name: 'Sendai', lat: 38.27, lon: 140.87 },
  { name: 'Saitama', lat: 35.86, lon: 139.65 },
  { name: 'Chiba', lat: 35.61, lon: 140.12 },
  { name: 'Tokyo', lat: 35.69, lon: 139.69 },
  { name: 'Yokohama', lat: 35.44, lon: 139.64 },
  { name: 'Nagoya', lat: 35.18, lon: 136.91 },
  { name: 'Kyoto', lat: 35.01, lon: 135.77 },
  { name: 'Osaka', lat: 34.69, lon: 135.5 },
  { name: 'Kobe', lat: 34.69, lon: 135.2 },
  { name: 'Hiroshima', lat: 34.39, lon: 132.46 },
  { name: 'Kitakyushu', lat: 33.88, lon: 130.88 },
  { name: 'Nogata', lat: 33.74, lon: 130.73 },
  { name: 'Fukuoka', lat: 33.59, lon: 130.4 },
  { name: 'Kumamoto', lat: 32.8, lon: 130.71 },
  { name: 'Kagoshima', lat: 31.6, lon: 130.56 },
  { name: 'Naha', lat: 26.21, lon: 127.68 },
]

export const cityByName = (name) => CITIES.find((c) => c.name === name) || null

const ARCHIVE = 'https://archive-api.open-meteo.com/v1/archive'
const FORECAST = 'https://api.open-meteo.com/v1/forecast'
const PREFIX = 'mvs.temps.v1.'
const RECENT_TTL_MS = 3 * 60 * 60 * 1000
// The archive runs about five days behind; a month is final a little after that.
const FINAL_AFTER_DAYS = 8

const pad = (n) => String(n).padStart(2, '0')
const isoOf = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
const dayMs = 86_400_000
const parse = (day) => Date.parse(`${day}T00:00:00Z`)
const monthEnd = (month) => {
  const [y, m] = month.split('-').map(Number)
  return isoOf(new Date(Date.UTC(y, m, 0)))
}

export function monthsBetween(from, to) {
  const out = []
  let [y, m] = from.slice(0, 7).split('-').map(Number)
  const end = to.slice(0, 7)
  for (let guard = 0; guard < 240; guard++) {
    const key = `${y}-${pad(m)}`
    out.push(key)
    if (key >= end) break
    m++
    if (m > 12) [y, m] = [y + 1, 1]
  }
  return out
}

const where = (city) => `latitude=${city.lat.toFixed(2)}&longitude=${city.lon.toFixed(2)}`

const read = (key) => {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null')
  } catch {
    return null
  }
}
const write = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* full or blocked: it is fetched again next time */
  }
}

async function getDaily(url, fetchFn) {
  const res = await fetchFn(url)
  if (!res.ok) throw new Error(`weather: ${res.status}`)
  const body = await res.json()
  const time = body?.daily?.time || []
  const temp = body?.daily?.temperature_2m_mean || []
  const out = {}
  time.forEach((day, i) => {
    if (Number.isFinite(temp[i])) out[day] = temp[i]
  })
  return out
}

// { 'YYYY-MM-DD': °C } covering from..to as far as the data reaches.
//
// Never throws: a failed request leaves its days out, and the page says the
// weather is not available rather than showing a wrong reason.
export async function dailyTemps(city, from, to, { fetchFn = globalThis.fetch, now = Date.now() } = {}) {
  if (!city || !from || !to || from > to) return {}
  const today = isoOf(new Date(now))
  const finalBefore = isoOf(new Date(now - FINAL_AFTER_DAYS * dayMs))
  const temps = {}
  const base = `${PREFIX}${city.lat.toFixed(2)},${city.lon.toFixed(2)}.`

  // 1. Final months: from the phone, or one archive request for all that are missing.
  const final = monthsBetween(from, to).filter((m) => monthEnd(m) <= finalBefore)
  const missing = []
  for (const m of final) {
    const kept = read(base + m)
    if (kept) Object.assign(temps, kept)
    else missing.push(m)
  }
  if (missing.length) {
    try {
      const start = `${missing[0]}-01`
      const end = monthEnd(missing.at(-1))
      const got = await getDaily(
        `${ARCHIVE}?${where(city)}&start_date=${start}&end_date=${end}&daily=temperature_2m_mean&timezone=Asia%2FTokyo`,
        fetchFn
      )
      for (const m of missing) {
        const month = Object.fromEntries(Object.entries(got).filter(([d]) => d.startsWith(m)))
        // Kept only when the whole month came back.
        if (Object.keys(month).length >= Number(monthEnd(m).slice(8))) write(base + m, month)
        Object.assign(temps, month)
      }
    } catch {
      /* offline or refused: these days stay empty */
    }
  }

  // 2. The last weeks and the forecast, when the range reaches them.
  const needsRecent = monthsBetween(from, to).some((m) => monthEnd(m) > finalBefore)
  if (needsRecent && parse(to) >= now - 92 * dayMs) {
    const key = `${base}recent`
    let recent = read(key)
    if (!recent || now - recent.at > RECENT_TTL_MS || recent.today !== today) {
      try {
        const days = await getDaily(
          `${FORECAST}?${where(city)}&daily=temperature_2m_mean&past_days=92&forecast_days=16&timezone=Asia%2FTokyo`,
          fetchFn
        )
        recent = { at: now, today, days }
        write(key, recent)
      } catch {
        recent = recent || null
      }
    }
    for (const [day, t] of Object.entries(recent?.days || {})) {
      if (day >= from && day <= to && !Number.isFinite(temps[day])) temps[day] = t
    }
  }
  return temps
}
