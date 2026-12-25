// Commute mode: a switch, not a page that is always there.
//
// While it is on, every working day between the two dates costs the same
// amount, like a recurring payment. Switched off, nothing is added and the
// Commute page leaves the menu; the days already recorded stay.
//
// Stored on settings.commute:
//   enabled      the switch
//   startDate    'YYYY-MM-DD', first day it counts. Settings from before this
//                existed have none, so they read as off until switched on.
//   endDate      'YYYY-MM-DD' or null for no end
//   perDay       yen for a day, there and back
//   fare         half of perDay: older screens still read a one-way fare
//   stops        ['Meinohama', 'Tenjin', 'Hakata'], changes in between
//   days         weekdays it runs on, 0 = Sunday
//   autoAdd      true = days are added by themselves, false = Home asks
//   doneThrough  last day already dealt with, added or not. A day deleted
//                afterwards therefore never comes back.
import { dateKey, isJpHoliday, isOtherTrip } from './commute'

export const WORK_WEEK = [1, 2, 3, 4, 5]
// Longest the switch can be set to reach back.
export const MAX_DAYS_BACK = 366

export const commuteSwitchedOn = (cfg) => Boolean(cfg?.enabled && cfg?.startDate)

// 'off' | 'soon' | 'on' | 'ended'
export function commuteStatus(cfg, today = new Date()) {
  if (!commuteSwitchedOn(cfg)) return 'off'
  const key = dateKey(today)
  if (key < cfg.startDate) return 'soon'
  if (cfg.endDate && key > cfg.endDate) return 'ended'
  return 'on'
}

// Whether Commute belongs in the menu.
export const commuteInMenu = (cfg, today) => ['soon', 'on'].includes(commuteStatus(cfg, today))

export const commutePerDay = (cfg) => cfg?.perDay ?? (cfg?.fare || 0) * 2

// A day splits into two trips. An odd amount gives the extra yen to the way
// there, so the two always add up to the day and neither has a half yen.
export function legFare(cfg, leg) {
  const day = commutePerDay(cfg)
  const there = Math.ceil(day / 2)
  return leg === 'toHome' ? day - there : there
}

export const routeText = (stops = [], leg = 'toOffice') =>
  (leg === 'toHome' ? [...stops].reverse() : stops).join(' → ')

export const keyToDate = (key) => {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y, m - 1, d, 12)
}

// The days still to be dealt with, oldest first: a chosen weekday, not a
// Japanese holiday, inside the dates, and with no commute logged by hand.
export function dueCommuteDays(cfg, trips = [], today = new Date()) {
  if (!commuteSwitchedOn(cfg)) return []
  const todayKey = dateKey(today)
  const last = cfg.endDate && cfg.endDate < todayKey ? cfg.endDate : todayKey
  const floor = new Date(today.getFullYear(), today.getMonth(), today.getDate() - MAX_DAYS_BACK, 12)
  const days = cfg.days ?? WORK_WEEK
  const logged = new Set(trips.filter((t) => !isOtherTrip(t)).map((t) => t.dateKey))

  const out = []
  const d = keyToDate(cfg.startDate)
  if (d < floor) d.setTime(floor.getTime())
  for (; dateKey(d) <= last; d.setDate(d.getDate() + 1)) {
    const key = dateKey(d)
    if (cfg.doneThrough && key <= cfg.doneThrough) continue
    if (!days.includes(d.getDay()) || isJpHoliday(d) || logged.has(key)) continue
    out.push(key)
  }
  return out
}

// ---- Reading a route typed in short ----------------------------------------
//
//   "meinohama > tenjin > hakata 560"        three stops, ¥560 a day
//   "meinohama 260 tenjin 210 hakata"        each ride's fare: ¥470 one way
//   "home to office via tenjin, pasmo"       the change goes in the middle

const PREFIXES = new Set(['shin', 'nishi', 'higashi', 'kita', 'minami', 'naka', 'hon', 'kami', 'shimo', 'moto', 'new', 'old'])
const METHODS = { pasmo: 'Pasmo', suica: 'Suica', nimoca: 'nimoca', cash: 'Cash' }
const ARROWS = /→|➔|➡|⇒|->|=>|>|〜|~|,|、|・|\n|から|まで|\s[-–—]\s|\s(?:to|then|and)\s/gi
// Below this a number is part of a name ("Terminal 2"), not a fare.
const SMALLEST_FARE = 50

const tidy = (s) =>
  s
    .replace(/^[\s.:;/-]+|[\s.:;/-]+$/g, '')
    .replace(/\s+/g, ' ')
    .replace(/(^|[\s-])([a-z])/g, (_, gap, c) => gap + c.toUpperCase())

// "shin osaka kyoto" → Shin Osaka, Kyoto
function wordsToStops(text) {
  const stops = []
  let held = ''
  for (const word of text.split(/\s+/).filter(Boolean)) {
    held = held ? `${held} ${word}` : word
    if (PREFIXES.has(word.toLowerCase())) continue
    stops.push(held)
    held = ''
  }
  if (held) stops.push(held)
  return stops
}

export function parseRoute(input) {
  // NFKC turns full-width digits and symbols into plain ones.
  let text = ` ${String(input || '').normalize('NFKC')} `
  let perDay = null
  let method = null

  text = text.replace(/[¥]?\s*(\d[\d,]*)\s*(?:yen|円)?\s*(?:\/|per|a)\s*day\b|\bdaily\s*[¥]?\s*(\d[\d,]*)/gi, (_, a, b) => {
    perDay = Number((a || b).replace(/,/g, ''))
    return ' '
  })
  text = text.replace(/\b(pasmo|suica|nimoca|cash)\b/gi, (m) => {
    method = METHODS[m.toLowerCase()]
    return ' '
  })

  const fares = []
  const MARK = '\u0001'
  text = text.replace(/[¥]?\s*(\d[\d,]*)\s*(?:yen\b|円)?/gi, (whole, digits) => {
    const n = Number(digits.replace(/,/g, ''))
    if (n < SMALLEST_FARE) return whole
    fares.push(n)
    return MARK
  })

  // "A to C via B": the change is said last but happens in the middle.
  const via = text.match(/^(.*?)\s(?:via|through)\s(.*)$/i)
  let middle = []
  if (via) {
    text = via[1]
    middle = via[2].replaceAll(MARK, ' ').split(ARROWS).map(tidy).filter(Boolean)
  }

  const explicit = text.search(ARROWS) !== -1
  const parts = text.replace(ARROWS, MARK).split(MARK)
  let stops = (explicit ? parts : parts.flatMap(wordsToStops)).map(tidy).filter(Boolean)
  if (middle.length > 0 && stops.length >= 2) stops = [...stops.slice(0, -1), ...middle, stops.at(-1)]
  stops = stops.filter((s, i) => i === 0 || s.toLowerCase() !== stops[i - 1].toLowerCase())

  // One number is the day's cost. Several are the rides one way, so the day
  // is all of them, twice.
  if (perDay === null && fares.length > 0) {
    perDay = fares.length === 1 ? fares[0] : fares.reduce((a, b) => a + b, 0) * 2
  }
  return { stops, perDay, method }
}
