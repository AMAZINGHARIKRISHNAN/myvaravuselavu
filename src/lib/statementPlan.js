// Lines read off screenshots → what each one is, and what saving it writes.
//
// Three things can go wrong with a list like this, and each has its own step:
//
//   the direction   decideDirections: money in or out, from the best evidence
//                   on the picture (balance, sign, kind, colour)
//   doubles         planImport checks every line against buildHistory, the same
//                   signed list that explains an account's balance, so a line is
//                   "already there" whichever page it was logged from
//   your own money  a bank → PayPay charge or a Pasmo top-up is a move, not
//                   spending, and appears on BOTH histories but is saved once
//   money back      a refund or a cancelled payment (a bike share holds one
//                   amount and charges another) is taken off its payment, so
//                   only what it really cost is saved (pairRefunds)
//   PayPay Points   store money, never yen: points earned, and the part of a
//                   payment they paid, go to PayPay Points (storePoints), and
//                   only the yen part counts as spending from PayPay
//
// Indian histories go through the same steps in rupees. What differs there is
// that one UPI payment shows in the UPI app AND in the bank (pairPayments), and
// that you may have logged it as “UPI” rather than under the bank's name.
//
// Everything here is pure. The screen keeps the pictures and the changes made
// by hand (`edits`) and works the plan out again whenever anything changes, so
// a line that has just been saved is found in the records like any other.
import { categoryForMerchant, mergeStoreMemory, normalizeStore, storeKey, storeMemory, storeProfiles } from './stores'
import { buildHistory } from './wallet'
import { findPlace, moneyPlaces, moveOps } from './moveMoney'
import { dateKey } from './commute'
import { dueCommuteDays, keyToDate } from './commuteMode'
import { salaryIncomeFor, salaryStatus } from './salary'
import { activeTrip } from './trips'
import { isRouteCategory, normalizePlace } from './route'
import { formatByCountry, formatJPY, toDate } from './format'
import { STATEMENT_APPS, countryOfApp } from './statementRead'
import { KIND_LABEL as BILL_LABEL } from './billRead'

// What a line can be saved as, by which way the money went. `bank` kinds make
// no sense for a travel card, which can only be loaded and spent, and a
// `country` kind only in that country: your income is in yen.
export const KINDS = [
  { key: 'spent', label: 'Spent', dir: 'out' },
  { key: 'move', label: 'My own money', dir: 'out', bank: true },
  { key: 'cash', label: 'Cash taken out', dir: 'out', bank: true },
  { key: 'fee', label: 'Bank fee', dir: 'out', bank: true },
  { key: 'home', label: 'Sent to India', dir: 'out', bank: true, country: 'JP' },
  { key: 'home', label: 'From Japan', dir: 'in', bank: true, country: 'IN' },
  { key: 'income', label: 'Income', dir: 'in', bank: true, country: 'JP' },
  { key: 'move', label: 'My own money', dir: 'in' },
  { key: 'cash', label: 'Cash put in', dir: 'in', bank: true },
  { key: 'credit', label: 'Other money in', dir: 'in', bank: true },
  { key: 'points', label: 'PayPay Points', dir: 'in', paypay: true },
  { key: 'points', label: 'PayPay Points', dir: 'out', paypay: true },
]

export const kindsFor = (dir, place) => {
  // “UPI” is a way to pay, not a place: nothing can be put into it.
  if (place?.kind === 'method') return KINDS.filter((k) => k.key === 'spent' && k.dir === dir)
  return KINDS.filter(
    (k) =>
      k.dir === dir && !(k.bank && place?.kind === 'card') && (!k.country || k.country === (place?.country || 'JP')) &&
      (!k.paypay || isPayPay(place?.label))
  )
}

// PayPay Points are kept with the other store points (Shopping), under this name.
export const PAYPAY_POINTS = 'PayPay'

// ---- Places ----------------------------------------------------------------

const UPI = { key: 'method:UPI', label: 'UPI', country: 'IN', kind: 'method' }

// Where a history can belong: in yen your accounts and the cards you load
// yourself, in rupees your accounts and plain “UPI”, which moves no balance.
export const importPlaces = (accounts = [], country = 'JP') => {
  const places = moneyPlaces(accounts).filter((p) => p.country === country && p.kind !== 'cash')
  return country === 'IN' ? [...places, UPI] : places
}

const APP_NAMES = {
  mufg: /mufg|ufj|三菱/i,
  paypay: /paypay|ペイペイ/i,
  pasmo: /pasmo|パスモ/i,
  nimoca: /nimoca|ニモカ/i,
}

const plain = (s) => String(s || '').normalize('NFKC')
export const isPayPay = (label) => APP_NAMES.paypay.test(plain(label))

// The place a picture belongs to, or null when that has to be asked.
export function guessPlace(app, places) {
  const named = APP_NAMES[app] && places.find((p) => APP_NAMES[app].test(plain(p.label)))
  if (named) return named
  // With one bank account, a bank's history can only be that one.
  const banks = places.filter((p) => p.kind === 'account' && !isPayPay(p.label))
  if (['mufg', 'inbank', 'upi'].includes(app) && banks.length === 1) return banks[0]
  return app === 'upi' && banks.length === 0 ? places.find((p) => p.kind === 'method') || null : null
}

// Another of your own places named in the description ("PayPay", "ﾊﾟｽﾓ").
function placeNamed(text, places, self) {
  const t = plain(text).toLowerCase()
  return places.find((p) => {
    if (p.label === self?.label) return false
    const known = Object.values(APP_NAMES).find((re) => re.test(plain(p.label)))
    return known ? known.test(t) : p.label.length >= 4 && t.includes(p.label.toLowerCase())
  })
}

// ---- Direction ---------------------------------------------------------------

const CERTAIN = { purchase: 'out', ride: 'out', fee: 'out', salary: 'in', interest: 'in', refund: 'in' }
const LIKELY = { cash: 'out', sent: 'out', received: 'in', points: 'in' }
const opposite = (dir) => (dir === 'in' ? 'out' : 'in')
// Rupees carry paise, and 98.1 − 48 is not exactly 50.1 to a computer.
export const same = (a, b) => Math.abs(a - b) < 0.005

// How far a piece of evidence can be trusted, best first.
const TRUST = ['edit', 'balance', 'sign', 'type', 'colour', 'likely', 'guess']

// The balance beside each line settles it outright: the change from one line to
// the next is the amount, up or down. Histories run newest first or oldest
// first, so both readings are tried and the one that fits more lines is used.
// A change that is not the amount means a figure was misread or a line is gone.
//
// Also says which way the list runs, which balanceCheck needs to find the
// newest line on a picture.
export function fromBalances(lines) {
  const read = (step) =>
    lines.map((l, i) => {
      const before = lines[i + step]
      if (l.balance == null || before?.balance == null) return null
      const change = l.balance - before.balance
      if (!same(Math.abs(change), l.amount)) return 'misfit'
      return change > 0 ? 'in' : 'out'
    })
  const hits = (r) => r.filter((x) => x === 'in' || x === 'out').length
  const newestFirst = read(1)
  const oldestFirst = read(-1)
  const moments = lines.filter((l) => l.date).map((l) => `${l.date} ${l.time || ''}`)
  const climbing = moments.length > 1 && moments[0] < moments.at(-1)
  const [a, b] = climbing ? [oldestFirst, newestFirst] : [newestFirst, oldestFirst]
  const best = hits(b) > hits(a) ? b : a
  return {
    // Nothing fits at all: those figures are not a running balance.
    dirs: hits(best) > 0 ? best : lines.map(() => null),
    oldestFirst: best === oldestFirst,
  }
}

// What an app is known to print, where its pictures do not teach otherwise:
// PayPay shows money in green and money out in black.
const HABITS = { paypay: { green: 'in', plain: 'out' } }

// Takes the lines of each picture and returns [{ dir, by, misfit }] for each.
//
// Colour is only a habit of each app, and which colour means "out" differs. So
// it is learned from the lines already settled by better evidence, unless you
// said what red means (`redMeans`). With nothing to learn from, red is out (and
// the screen shows that choice so it can be turned round), or green is in.
export function decideDirections(pictures, { wallet = false, redMeans = null, habit = null } = {}) {
  const read = pictures.map((lines) => {
    const balances = fromBalances(lines).dirs
    return lines.map((line, i) => {
      const settled = () => {
        if (balances[i] === 'in' || balances[i] === 'out') return { dir: balances[i], by: 'balance' }
        if (line.sign) return { dir: line.sign === '+' ? 'in' : 'out', by: 'sign' }
        if (CERTAIN[line.type]) return { dir: CERTAIN[line.type], by: 'type' }
        if (line.type === 'charge') return { dir: wallet ? 'in' : 'out', by: 'type' }
        return null
      }
      return { line, found: settled(), misfit: balances[i] === 'misfit' }
    })
  })

  const all = read.flat()
  const meaning = {}
  const votes = {}
  for (const { line, found } of all) {
    // A cancelled payment is printed greyed out: it teaches nothing about colour.
    if (found && line.color && !line.cancelled) votes[line.color] = (votes[line.color] || 0) + (found.dir === 'in' ? 1 : -1)
  }
  for (const [c, v] of Object.entries(votes)) if (v !== 0) meaning[c] = v > 0 ? 'in' : 'out'
  const colours = [...new Set(all.map((x) => x.line.color).filter(Boolean))]
  const others = colours.filter((c) => c !== 'red')
  if (redMeans) {
    meaning.red = redMeans
    for (const c of others) meaning[c] = opposite(redMeans)
  } else if (colours.length === 1) {
    // One colour for everything says nothing about direction.
    delete meaning[colours[0]]
  } else if (colours.includes('red')) {
    // Knowing one side gives the other.
    const known = others.find((c) => meaning[c])
    if (!meaning.red) meaning.red = known ? opposite(meaning[known]) : 'out'
    for (const c of others) if (!meaning[c]) meaning[c] = opposite(meaning.red)
  } else if (colours.includes('green')) {
    const rest = colours.filter((c) => c !== 'green')
    const known = rest.find((c) => meaning[c])
    if (!meaning.green) meaning.green = known ? opposite(meaning[known]) : 'in'
    for (const c of rest) if (!meaning[c]) meaning[c] = opposite(meaning.green)
  }
  // The app's own habit fills in what these pictures did not teach.
  if (habit && !redMeans) {
    for (const [c, dir] of Object.entries(habit)) if (!votes[c] || votes[c] > 0 === (dir === 'in')) meaning[c] = dir
  }

  return read.map((lines) =>
    lines.map(({ line, found, misfit }) => {
      if (found) return { ...found, misfit }
      if (meaning[line.color]) return { dir: meaning[line.color], by: 'colour', misfit }
      if (LIKELY[line.type]) return { dir: LIKELY[line.type], by: 'likely', misfit }
      return { dir: 'out', by: 'guess', misfit }
    })
  )
}

// ---- What a line is ----------------------------------------------------------

const ABROAD = /wise|ワイズ|western ?union|ウエスタン|ウェスタン|remit|レミット|smiles|スマイルズ|海外送金|外国送金/i
const ATM = /\batm\b|\bcash (wdl|withdrawal)|引出|引き出し|出金|現金|^カード$/i
const FEE = /手数料/
const FEE_IN = /\b(chrgs?|chgs?|charges|amc)\b/i
const SALARY = /給与|給料|賞与|salary|payroll/i

function suggestKind(line, dir, place, places) {
  if (line.type === 'points') return { kind: 'points' }
  const card = place?.kind === 'card'
  if (card) return { kind: dir === 'out' ? 'spent' : 'move' }
  if (place?.kind === 'method') return { kind: dir === 'out' ? 'spent' : 'credit' }
  const t = `${plain(line.text)} ${plain(line.shop)}`.trim()
  const named = placeNamed(t, places, place)
  if (line.country === 'IN') {
    if (dir === 'out' && line.type !== 'fee' && !FEE_IN.test(line.text)) {
      if (named?.kind === 'account') return { kind: 'move', other: named.label }
      return { kind: line.type === 'cash' || ATM.test(line.text) ? 'cash' : 'spent' }
    }
    if (dir === 'out') return { kind: 'fee' }
    if (ABROAD.test(t)) return { kind: 'home' }
    return named?.kind === 'account' ? { kind: 'move', other: named.label } : { kind: line.type === 'cash' ? 'cash' : 'credit' }
  }
  if (dir === 'out') {
    if (line.type === 'fee' || FEE.test(t)) return { kind: 'fee' }
    if (ABROAD.test(t)) return { kind: 'home' }
    if (named) return { kind: 'move', other: named.label }
    if (line.type === 'cash' || ATM.test(plain(line.text))) return { kind: 'cash' }
    return { kind: 'spent' }
  }
  if (line.type === 'salary' || SALARY.test(t)) return { kind: 'income' }
  if (line.type === 'charge' || (named && line.type !== 'refund')) return { kind: 'move', other: named?.label }
  if (line.type === 'cash') return { kind: 'cash' }
  return { kind: 'credit' }
}

// Where the money for a top-up came from when the history does not say: the
// source used last time, or the only bank account there is.
function usualSource(place, places, recharges) {
  const last = recharges
    .filter((r) => (r.card || 'Pasmo') === place.label && r.paidFrom)
    .sort((a, b) => (toDate(b.date)?.getTime() || 0) - (toDate(a.date)?.getTime() || 0))[0]
  if (last) return last.paidFrom
  const banks = places.filter((p) => p.kind === 'account' && p.label !== place.label && !isPayPay(p.label))
  return banks.length === 1 ? banks[0].label : ''
}

// The yen that really moved: a payment less the PayPay Points and the money
// given back that covered part of it. A points line moves no yen at all.
export const cashOf = (line) =>
  line.kind === 'points' ? 0 : Math.max(0, line.amount - (line.points || 0) - (line.refunded || 0))
export const signed = (line) => (line.dir === 'in' ? cashOf(line) : -cashOf(line))
const daysApart = (a, b) => Math.abs(Math.round((keyToDate(a) - keyToDate(b)) / 86400000))
export const showDay = (key) => {
  const d = keyToDate(key)
  return `${d.getDate()} ${d.toLocaleString('en-GB', { month: 'short' })}`
}

// ---- The plan ------------------------------------------------------------------

// Scrolling screenshots overlap. A line counts as many times as it appears in
// the ONE picture that shows it most, so two equal fares on one picture stay
// two, and the same fare on two pictures stays one.
const sameLineKey = (l) => {
  if (l.balance != null) return `${l.date}|${l.amount}|b${l.balance}`
  // PayPay tops itself up by exactly what a payment needs, in the same minute:
  // the start of the name keeps the payment and its top-up apart.
  if (l.time) return `${l.date}|${l.amount}|t${l.time}|${storeKey(plain(l.text)).slice(0, 6)}`
  return `${l.date}|${l.amount}|${storeKey(plain(l.text))}`
}

function mergePictures(pictures, options) {
  const kept = []
  const byKey = new Map()
  // Lines by the minute and name alone, to spot one row read twice with two amounts.
  const byMoment = new Map()
  let repeats = 0
  const found = decideDirections(pictures.map((p) => p.lines), options)
  for (const [p, picture] of pictures.entries()) {
    const evidence = found[p]
    const seenHere = new Map()
    const last = picture.lines.length - 1
    picture.lines.forEach((raw, i) => {
      const key = sameLineKey(raw)
      const nth = seenHere.get(key) || 0
      seenHere.set(key, nth + 1)
      const copies = byKey.get(key) || []
      if (copies[nth]) {
        repeats += 1
        // The other picture may have shown the line above or below it.
        if (TRUST.indexOf(evidence[i].by) < TRUST.indexOf(copies[nth].by)) Object.assign(copies[nth], evidence[i])
        return
      }
      const line = { ...raw, ...evidence[i], id: `${picture.id}-${i}` }
      byKey.set(key, [...copies, line])
      kept.push(line)
      if (!raw.time) return
      // A row half under the screen's header still gets an amount read off
      // it, and a wrong one. The same minute and name on another picture with
      // another amount is that row: the one at the edge of its picture is
      // held back to be checked.
      const moment = `${raw.date}|${raw.time}|${storeKey(plain(raw.text)).slice(0, 6)}`
      const here = { line, p, edge: i === 0 ? 'top' : i === last ? 'bottom' : null }
      for (const other of byMoment.get(moment) || []) {
        if (other.p === p || same(other.line.amount, line.amount)) continue
        const suspect = [here, other].find((x) => x.edge === 'top') || [here, other].find((x) => x.edge === 'bottom')
        if (suspect) suspect.line.cutOff = (suspect === here ? other : here).line.amount
      }
      byMoment.set(moment, [...(byMoment.get(moment) || []), here])
    })
  }
  return { lines: kept, repeats }
}

// Why a line cannot be saved yet, or null.
export function lineProblem(line, place) {
  if (!place) return 'Choose the account first'
  if (!line.date) return 'Choose the date'
  if (!(line.amount > 0)) return 'Type the amount'
  if (line.kind === 'home') return 'Add it on Transfers'
  if (line.kind === 'move' && !line.other && !(place.kind === 'card' && line.dir === 'in')) {
    return line.dir === 'out' ? 'Choose where it went' : 'Choose where it came from'
  }
  return null
}

// pictures  [{ id, app, lines }], as read
// choices   { app: { place: label, redMeans } } made on the screen
// edits     { lineId: { dir, kind, other, category, shop, date, amount, pick } }
// saved     Set of line ids saved in this visit
// data      the live records, named as buildHistory names them, plus `trips`
//           (commute trips), `recurring` and the settings
export function planImport({ pictures = [], choices = {}, edits = {}, saved = new Set(), data = {}, settings = {}, today = new Date() }) {
  const accounts = settings?.accounts || []
  const expenses = data.expenses || []
  const memory = mergeStoreMemory(storeProfiles(expenses, { now: today }), storeMemory())

  const groups = Object.keys(STATEMENT_APPS)
    .filter((app) => pictures.some((p) => p.app === app))
    .map((app) => {
      const mine = pictures.filter((p) => p.app === app)
      const choice = choices[app] || {}
      const country = countryOfApp(app)
      const places = importPlaces(accounts, country)
      const place = (choice.place && places.find((p) => p.label === choice.place)) || guessPlace(app, places)
      const wallet = app === 'paypay' || place?.kind === 'card' || isPayPay(place?.label)
      const { lines, repeats } = mergePictures(mine, { wallet, redMeans: choice.redMeans || null, habit: HABITS[app] })
      return {
        app,
        label: STATEMENT_APPS[app].label,
        country,
        place,
        places,
        pictures: mine.length,
        repeats,
        // Asked only where a colour is what decided, or would have helped.
        askRed: lines.some((l) => l.color === 'red' && ['colour', 'likely', 'guess'].includes(l.by)),
        redMeans: choice.redMeans || lines.find((l) => l.color === 'red' && l.by === 'colour')?.dir || 'out',
        lines: lines.map((l) => describe({ ...l, country }, edits[l.id] || {}, { place, places, memory, recharges: data.recharges || [] })),
      }
    })

  for (const group of groups) matchRecords(group, { data, accounts, saved })
  for (const group of groups) matchPoints(group, data.storePoints || [])
  pairMoves(groups)
  pairPayments(groups, edits)
  for (const group of groups) pairRefunds(group, { edits, expenses })
  for (const group of groups) matchBills(group, { edits, expenses })
  for (const group of groups) {
    checkCommute(group, { data, settings, today })
    checkOthers(group, { data, settings })
    for (const line of group.lines) {
      if (line.misfit && line.status === 'new') {
        line.status = 'check'
        line.reason = 'Check the amount. It does not fit the balance next to it.'
      }
      if (line.cutOff && line.status === 'new') {
        line.status = 'check'
        line.reason = `Probably cut off at the edge of the picture: another picture shows this time and name as ${formatByCountry(line.cutOff, group.country)}. Tick it only if it is a separate one.`
      }
      // Nothing on the picture said which way it went: never ticked on a guess.
      if (line.by === 'guess' && line.status === 'new') {
        line.status = 'check'
        line.reason = 'Not sure if this is money in or out. Open it, choose, then tick it.'
      }
      line.problem = lineProblem(line, group.place)
      const pickable = ['new', 'check', 'logged'].includes(line.status)
      line.pick = pickable && (edits[line.id]?.pick ?? line.status === 'new')
    }
  }
  return groups
}

function describe(raw, edit, { place, places, memory, recharges }) {
  const line = { ...raw, ...pickDefined(edit, ['dir', 'date', 'amount']) }
  if (edit.points !== undefined) line.points = Number(edit.points) || 0
  if (edit.dir) line.by = 'edit'
  // A figure typed by hand has been checked by hand.
  if (edit.amount !== undefined) line.misfit = false
  const guess = suggestKind(line, line.dir, place, places)
  const allowed = kindsFor(line.dir, place).some((k) => k.key === edit.kind)
  line.kind = allowed ? edit.kind : guess.kind
  // Points pay only for something bought, and never more than its price.
  line.points = line.kind === 'spent' && line.dir === 'out' ? Math.min(line.points || 0, line.amount) : 0
  line.other = edit.other ?? guess.other ?? ''
  if (line.kind === 'move' && line.dir === 'in' && line.other === '' && edit.other === undefined && place) {
    line.other = usualSource(place, places, recharges)
  }
  const ride = line.type === 'ride'
  // A name is worth keeping for a shop or a person. For a fee, a move or a
  // ride the app has its own words, and 物販 ("goods") names nobody.
  // A ride between two stations is named by them; a bike share by its name.
  const named = (!ride || (line.shop && !line.from && !line.to)) && ['spent', 'income', 'credit'].includes(line.kind)
  const printed = line.type === 'interest' ? 'Interest' : /^物販/.test(line.text) ? '' : line.text
  line.shop = edit.shop ?? (named ? line.shop || printed : '')
  const known = memory.find((m) => storeKey(m.name) === storeKey(line.shop))
  line.category =
    edit.category ??
    (ride ? 'Transport' : (known?.category ?? categoryForMerchant(`${line.shop} ${raw.text}`) ?? 'Other'))
  line.status = 'new'
  line.reason = ''
  // Crossed out or "Payment Canceled": it never went through.
  if (line.cancelled) {
    line.status = 'skip'
    line.reason = 'Cancelled, so no money moved. Not saved.'
  }
  return line
}

const pickDefined = (from, keys) =>
  Object.fromEntries(keys.filter((k) => from[k] !== undefined && from[k] !== '').map((k) => [k, from[k]]))

// Lines the app already has. Every record explains at most one line, exact days
// first, so three ¥210 fares with two logged leaves one to add.
function matchRecords(group, { data, accounts, saved }) {
  for (const line of group.lines) if (saved.has(line.id)) line.status = 'saved'
  if (!group.place) return
  const { place, country, places } = group
  const rowsOf = (label, more) =>
    buildHistory(label, { ...data, country, accounts })
      .filter((r) => r.date && !Number.isNaN(r.date.getTime()))
      .map((r) => ({ ...r, ...more, key: dateKey(r.date), used: false }))
  const rows = rowsOf(place.label)
  // One UPI payment can be logged as “UPI” or under the bank it came from.
  // Either way it is in the app, so both are looked at.
  if (country === 'IN') {
    const others = places.filter((p) => p.label !== place.label && (place.kind === 'method' || p.kind === 'method'))
    for (const p of others) rows.push(...rowsOf(p.label, { paidAs: p.label }).filter((r) => r.kind === 'expense'))
  }
  group.rows = rows

  const claim = (line, days) => {
    const near = rows
      .filter((r) => !r.used && same(r.amount, signed(line)) && daysApart(r.key, line.date) <= days)
      .sort((a, b) => daysApart(a.key, line.date) - daysApart(b.key, line.date))[0]
    if (!near) return null
    near.used = true
    line.paidAs = near.paidAs
    line.row = near
    return near
  }
  // Points and a payment paid all in points move no yen: matchPoints has them.
  const dated = group.lines.filter((l) => l.date && cashOf(l) > 0)
  // What was saved a moment ago takes its own record before anything else can.
  for (const line of dated.filter((l) => l.status === 'saved')) claim(line, 0)
  for (const line of dated.filter((l) => l.status === 'new')) {
    const row = claim(line, 0)
    if (row) {
      line.status = 'logged'
      line.reason = `Already in the app: ${row.label}`
    }
  }
  const days = STATEMENT_APPS[group.app].days
  if (days === 0) return
  for (const line of dated.filter((l) => l.status === 'new')) {
    const row = claim(line, days)
    if (row) {
      // A transfer takes a day or two to arrive, so that one is expected.
      line.status = line.kind === 'home' ? 'logged' : 'check'
      line.reason = `Looks like “${row.label}” on ${showDay(row.key)}, which is already in the app.`
    }
  }
}

// MUFG says "PayPay −5,000" and PayPay says "charge +5,000". One move, so the
// side the money left is kept and the other one is only shown.
function pairMoves(groups) {
  for (const to of groups) {
    for (const into of to.lines) {
      if (!to.place || into.status !== 'new' || into.dir !== 'in' || into.kind !== 'move') continue
      for (const from of groups) {
        if (from === to || !from.place) continue
        const out = from.lines.find(
          (l) =>
            // Also once it is saved, until the new record has come back.
            ['new', 'saved'].includes(l.status) && !l.paired && l.dir === 'out' && l.kind === 'move' && l.other === to.place.label &&
            l.amount === into.amount && l.date && into.date && daysApart(l.date, into.date) <= 1
        )
        if (!out) continue
        out.paired = true
        into.status = 'paired'
        into.reason = `Same money as the ${from.label} line, so it is saved once.`
        break
      }
    }
  }
}

// A UPI payment is printed by the UPI app and again by the bank. The bank's
// line is kept, because that is the one that moves a balance, and it takes the
// UPI app's name for the shop, which is the readable one.
function pairPayments(groups, edits) {
  const bank = groups.find((g) => g.app === 'inbank' && g.place)
  const upi = groups.find((g) => g.app === 'upi')
  if (!bank || !upi) return
  for (const line of upi.lines) {
    if (line.status !== 'new' || !line.date) continue
    const twin = bank.lines
      .filter((l) => ['new', 'check', 'saved'].includes(l.status) && !l.paired && l.date)
      .filter((l) => l.dir === line.dir && same(l.amount, line.amount) && daysApart(l.date, line.date) <= 1)
      .sort((a, b) => daysApart(a.date, line.date) - daysApart(b.date, line.date))[0]
    if (!twin) continue
    twin.paired = true
    line.status = 'paired'
    line.reason = `Same payment as the ${bank.label} line, so it is saved once.`
    if (twin.kind !== 'spent' || line.kind !== 'spent' || !line.shop) continue
    const edit = edits[twin.id] || {}
    if (edit.shop === undefined) {
      twin.shop = line.shop
      if (line.type === 'sent') twin.type = 'sent' // a person, not a shop
    }
    if (edit.category === undefined) twin.category = line.category
  }
}

// PayPay Points already in the app: a points line, or a payment PayPay Points
// paid in full, is found among the store points on the same day.
const pointsDelta = (line) => (line.kind === 'points' ? (line.dir === 'in' ? line.amount : -line.amount) : -(line.points || 0))
function matchPoints(group, entries) {
  if (!isPayPay(group.place?.label)) return
  const left = entries
    .filter((e) => e.store === PAYPAY_POINTS && toDate(e.date))
    .map((e) => ({ amount: e.amount || 0, key: dateKey(toDate(e.date)), used: false }))
  const claim = (line) => {
    const found = left.find((e) => !e.used && same(e.amount, pointsDelta(line)) && e.key === line.date)
    if (found) found.used = true
    return found
  }
  const lines = group.lines.filter((l) => l.date && cashOf(l) === 0 && pointsDelta(l) !== 0)
  for (const line of lines.filter((l) => l.status === 'saved')) claim(line)
  for (const line of lines.filter((l) => l.status === 'new')) {
    if (!claim(line)) continue
    line.status = 'logged'
    line.reason = 'Already in the app: PayPay Points'
  }
}

// Money given back: a refund, or a payment taken back (取消). A bike share
// paid with PayPay may hold one amount and then charge another. Each is matched
// to the payment it gives back: the same shop, up to two weeks before, the exact
// amount first. With no shop named, only the same amount within two days.
//
// A payment not saved yet is saved for what it really cost, or not at all. One
// already in the app is changed when the money-back line is ticked.
const GIVEN_BACK = /返金|取消|取り消|キャンセル|refund|cancel/i
const REFUND_DAYS = 14
function pairRefunds(group, { edits, expenses }) {
  const show = (n) => formatByCountry(n, group.country)
  const backs = group.lines.filter(
    (l) =>
      l.status === 'new' && l.dir === 'in' && l.date && l.kind !== 'points' && edits[l.id]?.kind === undefined &&
      (l.type === 'refund' || GIVEN_BACK.test(l.text))
  )
  for (const back of backs) {
    const pool = group.lines.filter(
      (p) =>
        p.dir === 'out' && p.kind === 'spent' && p.date && p.date <= back.date && daysApart(p.date, back.date) <= REFUND_DAYS &&
        ['new', 'logged'].includes(p.status) && cashOf(p) >= back.amount - 0.005
    )
    // A line with no shop of its own is named by its printed words (返金).
    const key = GIVEN_BACK.test(back.shop) ? '' : storeKey(back.shop)
    const list = key
      ? pool.filter((p) => storeKey(p.shop) === key)
      : pool.filter((p) => same(cashOf(p), back.amount) && daysApart(p.date, back.date) <= 2)
    const exact = (p) => (same(cashOf(p), back.amount) ? 0 : 1)
    const payment = list.sort((a, b) => exact(a) - exact(b) || daysApart(a.date, back.date) - daysApart(b.date, back.date))[0]
    if (!payment) continue
    const name = payment.shop || 'the payment'
    const was = `${show(cashOf(payment))}, ${showDay(payment.date)}`
    const rest = cashOf(payment) - back.amount

    if (payment.status === 'new') {
      back.status = 'paired'
      if (same(rest, 0)) {
        payment.status = 'skip'
        payment.reason = `Given back on ${showDay(back.date)}, so it cost nothing and is not saved.`
        back.reason = `Gives back “${name}” (${was}), so neither is saved.`
      } else {
        payment.refunded = (payment.refunded || 0) + back.amount
        payment.reason = `${show(back.amount)} came back on ${showDay(back.date)}, so ${show(rest)} is saved.`
        back.reason = `Taken off “${name}” (${was}).`
        claimNet(group, payment)
      }
      continue
    }

    // Already in the app: change that record, unless it is shared with a group.
    const id = payment.row?.id?.startsWith('e-') ? payment.row.id.slice(2) : null
    const record = id && expenses.find((e) => e.id === id)
    back.status = 'check'
    if (!record || record.groupEntryId || !same(record.amount, cashOf(payment))) {
      back.reason = `Money back for “${name}” (${was}), which is in the app. Change that payment in History instead of adding this.`
      continue
    }
    back.kind = 'refund'
    back.fix = { id, record, left: Math.max(0, record.amount - back.amount) }
    back.reason = same(rest, 0)
      ? `Gives back “${name}” (${was}), which is in the app. Tick it to remove that payment.`
      : `Money back for “${name}” (${was}), which is in the app. Tick it to make that payment ${show(rest)}.`
  }
}

// ---- House bills -------------------------------------------------------------

// A bill uploaded on House is a payment in History: an expense carrying
// `utility`. Paid through PayPay it shows under whoever collected it (the
// landlord, say), not the gas company, so it is known by its amount and dates.
// Found, the bill is marked paid from this account on this day instead of a
// second payment being added. Already added as well, the extra copy goes.
const BILL_DAYS = 35
const dayKeyOf = (value) => {
  const d = toDate(value)
  return d && !Number.isNaN(d.getTime()) ? dateKey(d) : null
}
function matchBills(group, { edits, expenses }) {
  if (!group.place || group.country !== 'JP') return
  const bills = expenses.filter((e) => e?.id && e.utility?.kind && (e.country || 'JP') === 'JP' && !e.groupEntryId)
  if (bills.length === 0) return
  const label = group.place.label
  const idOf = (line) => (line.row?.id?.startsWith('e-') ? line.row.id.slice(2) : null)
  // A bill that a line already stands for is that line's.
  const taken = new Map(group.lines.filter(idOf).map((l) => [idOf(l), l]))
  const gap = (bill, day) =>
    Math.min(...[bill.utility.dueDate, bill.utility.to, dayKeyOf(bill.date)].filter(Boolean).map((d) => daysApart(d, day)))

  for (const line of group.lines) {
    if (line.dir !== 'out' || line.kind !== 'spent' || !line.date || edits[line.id]?.kind !== undefined) continue
    const rowId = idOf(line)
    const row = rowId && expenses.find((e) => e.id === rowId)
    // Saved before as a plain payment, while the bill is in the app too.
    const twice = line.status === 'logged' && row && !row.utility && !row.groupEntryId
    if (!['new', 'check'].includes(line.status) && !twice) continue
    const bill = bills
      .filter((b) => [undefined, line].includes(taken.get(b.id)) && Math.abs(Number(b.amount) - cashOf(line)) <= 1)
      .filter((b) => gap(b, line.date) <= BILL_DAYS)
      .sort((a, b) => gap(a, line.date) - gap(b, line.date))[0]
    if (!bill) continue
    taken.set(bill.id, line)
    const u = bill.utility
    const name = `${BILL_LABEL[u.kind] || 'House'} bill`
    const span = isoKey(u.from) && isoKey(u.to) ? ` (${showDay(u.from)} – ${showDay(u.to)})` : ''
    line.kind = 'bill'
    line.billLabel = name
    line.bill = { id: bill.id, record: bill, dup: twice ? row : null }
    line.status = 'new'
    line.reason = twice
      ? `Saved twice: as “${row.store || row.note || 'a payment'}” and as your ${name.toLowerCase()}${span}. Tick to keep only the bill, paid with ${label} on ${showDay(line.date)}.`
      : `Your ${name.toLowerCase()}${span}. Marked paid with ${label} on ${showDay(line.date)}, not added again.`
  }
}
const isoKey = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))

// After money back, a payment may now match what was saved for it before.
function claimNet(group, line) {
  const days = STATEMENT_APPS[group.app].days
  const row = (group.rows || [])
    .filter((r) => !r.used && same(r.amount, signed(line)) && daysApart(r.key, line.date) <= days)
    .sort((a, b) => daysApart(a.key, line.date) - daysApart(b.key, line.date))[0]
  if (!row) return
  row.used = true
  line.status = 'logged'
  line.reason = `Already in the app: ${row.label}, after the money back`
}

// Commute mode writes a day as two fares; the card may show four short rides.
// The line-by-line check cannot see that those are the same day, so rides are
// also compared with the day as a whole.
function checkCommute(group, { data, settings, today }) {
  if (group.place?.kind !== 'card') return
  const label = group.place.label
  const left = (group.rows || []).filter((r) => !r.used && r.kind === 'expense')
  const isCommute = new Set((data.expenses || []).filter((e) => e.commuteTripId).map((e) => `e-${e.id}`))
  const cfg = settings?.commute
  const due = new Set((cfg?.method || 'Pasmo') === label ? dueCommuteDays(cfg, data.trips || [], today) : [])

  const rides = group.lines.filter((l) => l.status === 'new' && l.type === 'ride' && l.dir === 'out' && l.date)
  for (const day of new Set(rides.map((l) => l.date))) {
    const mine = rides.filter((l) => l.date === day)
    const booked = left.filter((r) => r.key === day && isCommute.has(r.id))
    const bookedSum = booked.reduce((s, r) => s - r.amount, 0)
    const sum = mine.reduce((s, l) => s + l.amount, 0)
    for (const line of mine) {
      if (booked.length > 0 && sum === bookedSum) {
        line.status = 'logged'
        line.reason = 'Commute mode already added this day'
      } else if (booked.length > 0) {
        line.status = 'check'
        line.reason = `Commute mode already added ${formatJPY(bookedSum)} for this day.`
      } else if (due.has(day)) {
        line.status = 'check'
        line.reason = 'This is a commute day. Commute mode will ask about it on Home.'
      }
    }
  }
}

function checkOthers(group, { data, settings }) {
  const { place, places, country } = group
  const label = place?.label
  const knowsPayPay = places.some((p) => isPayPay(p.label))
  for (const line of group.lines) {
    if (line.status !== 'new') continue
    if (line.kind === 'points') {
      if (!isPayPay(label)) {
        line.status = 'skip'
        line.reason = 'Points, not money, so they are not saved.'
      }
      continue
    }
    if (line.kind === 'home') {
      line.status = 'skip'
      line.reason =
        country === 'IN'
          ? 'Money from Japan goes on Transfers, so the yen that left is saved too.'
          : 'Add this one on Transfers, so the rupees that arrived are saved too.'
      continue
    }
    if (place?.kind === 'method' && line.dir === 'in') {
      line.status = 'skip'
      line.reason = '“UPI” holds no money. Choose your bank account above to add money that came in.'
      continue
    }
    if (country === 'JP' && !knowsPayPay && place?.kind === 'account' && isPayPay(`${line.text} ${line.shop}`)) {
      line.status = 'check'
      line.reason = 'This is your own PayPay money. Add PayPay to your Wallet first, or it counts as spending.'
      continue
    }
    if (!line.date) continue
    const month = line.date.slice(0, 7)
    const monthly = (data.recurring || []).find(
      (r) =>
        r.active && r.amount === line.amount && (r.lastGeneratedMonth || '') < month &&
        (line.dir === 'out' ? r.kind !== 'income' && (r.paymentMethod || r.fromAccount) === label : r.kind === 'income' && r.account === label)
    )
    if (monthly) {
      line.status = 'check'
      line.reason = `Same as your monthly “${monthly.label}”. Add it from Home, or here, but not both.`
    } else if (isSalary(line) && salaryIncomeFor(data.income || [], month)) {
      line.status = 'check'
      line.reason = 'A salary for this month is already in the app.'
    } else if (isSalary(line) && settings?.salaryLoggedMonth === month) {
      line.status = 'check'
      line.reason = 'This month’s salary is already marked as done.'
    }
  }
}

const isSalary = (line) => line.kind === 'income' && (line.type === 'salary' || SALARY.test(`${plain(line.text)} ${line.shop}`))

// ---- Saving --------------------------------------------------------------------

// The moment to store. A time printed on the picture is used as it is; without
// one, noon. Never "now": a balance you set this evening already contains this
// morning's coffee, and dating the coffee later would take it off twice.
export function momentOf(line, now = new Date()) {
  const at = keyToDate(line.date)
  if (line.time) at.setHours(...line.time.split(':').map(Number), 0, 0)
  return at > now ? now : at
}

export function lineOps(line, place, { accounts = [], trips = [], now = new Date() } = {}) {
  const date = momentOf(line, now)
  const { amount } = line
  const what = normalizeStore(line.shop) || normalizeStore(line.text)
  const country = place.country || 'JP'
  const entry = (direction, reason) => [
    { op: 'set', name: 'accountEntries', data: { direction, account: place.label, amount, country, reason, date } },
  ]

  if (line.kind === 'points') {
    return [{
      op: 'set',
      name: 'storePoints',
      data: { store: PAYPAY_POINTS, amount: line.dir === 'in' ? amount : -amount, date, note: line.dir === 'in' ? 'Earned' : 'Taken off' },
    }]
  }
  // Money back for a payment already saved: that payment is changed, and the
  // change carries its own way back for Undo.
  if (line.kind === 'refund' && line.fix) {
    const { id, record, left } = line.fix
    if (left > 0) {
      return [{
        op: 'update', name: 'expenses', id, data: { amount: left },
        undo: { op: 'update', name: 'expenses', id, data: { amount: record.amount } },
      }]
    }
    const { id: _id, ...was } = record
    return [{ op: 'delete', name: 'expenses', id, undo: { op: 'set', name: 'expenses', id, data: was } }]
  }
  // A House bill paid from here: the bill becomes this payment, once.
  if (line.kind === 'bill') {
    const { id, record, dup } = line.bill
    const ops = [{
      op: 'update', name: 'expenses', id, data: { paymentMethod: place.label, date },
      undo: { op: 'update', name: 'expenses', id, data: { paymentMethod: record.paymentMethod ?? '', date: record.date } },
    }]
    if (dup) {
      const { id: dupId, ...was } = dup
      ops.push({ op: 'delete', name: 'expenses', id: dupId, undo: { op: 'set', name: 'expenses', id: dupId, data: was } })
    }
    return ops
  }
  if (line.kind === 'fee') return entry('debit', normalizeStore(line.shop) || 'Bank fee')
  if (line.kind === 'credit') return entry('credit', what || 'Money in')
  if (line.kind === 'income') {
    const source = isSalary(line) ? 'Salary' : what || 'Money in'
    return [{
      op: 'set',
      name: 'income',
      data: { amount, source, gross: null, net: null, account: place.label, country, note: '', date },
    }]
  }
  if (line.kind === 'move' || line.kind === 'cash') {
    const all = moneyPlaces(accounts)
    const other = line.kind === 'cash' ? findPlace(all, `cash:${country}`) : all.find((p) => p.label === line.other && p.country === country)
    // A top-up from somewhere the app does not know: only the card goes up.
    if (!other) {
      return [{
        op: 'set',
        name: 'pasmoRecharges',
        data: { card: place.label, amount, setTo: null, paidFrom: null, date, note: '' },
      }]
    }
    return line.dir === 'out'
      ? moveOps({ from: place, to: other, amount, date })
      : moveOps({ from: other, to: place, amount, date })
  }

  const journey = isRouteCategory(line.category)
  const from = journey ? normalizePlace(line.from) : ''
  const to = journey ? normalizePlace(line.to) : ''
  const person = ['sent', 'transfer'].includes(line.type) && Boolean(what)
  const trip = activeTrip(trips, date)
  const cash = cashOf(line)
  const points = line.points || 0
  // PayPay Points are store money: they leave PayPay Points, not your yen.
  const spentPoints = points > 0
    ? [{ op: 'set', name: 'storePoints', data: { store: PAYPAY_POINTS, amount: -points, date, note: `Paid at ${what || 'a shop'}` } }]
    : []
  if (cash <= 0) return spentPoints
  const extra = [
    points > 0 && `Plus ${points.toLocaleString()} PayPay Points`,
    line.refunded > 0 && `After ${formatByCountry(line.refunded, country)} back`,
  ].filter(Boolean).join(' · ')
  const note = person ? `To ${what}` : from && to ? `${from} → ${to}` : ''
  return [...spentPoints, {
    op: 'set',
    name: 'expenses',
    data: {
      amount: cash,
      category: line.category,
      country,
      paymentMethod: place.label,
      // A person you paid is not a shop, and would end up ranked as one.
      store: person ? '' : normalizeStore(line.shop),
      fromPlace: from,
      toPlace: to,
      note: [note, extra].filter(Boolean).join(' · '),
      date,
      ...(trip ? { tripId: trip.id } : {}),
    },
  }]
}

// Firestore takes 500 writes at once. A line's own writes are never split.
const OPS_PER_COMMIT = 400

// Every ticked line → [{ ops, ids }], one entry per commit.
export function saveBatches(groups, { accounts = [], trips = [], settings = {}, now = new Date() } = {}) {
  const batches = []
  const { monthKey, alreadyLogged } = salaryStatus(settings, now)
  for (const { place, lines } of groups) {
    for (const line of lines) {
      if (!line.pick || line.problem) continue
      const ops = lineOps(line, place, { accounts, trips, now })
      // Stops the Home card from asking for a salary that is now in.
      if (isSalary(line) && !alreadyLogged && line.date.startsWith(monthKey)) {
        ops.push({ op: 'update', name: 'profile', id: 'settings', data: { salaryLoggedMonth: monthKey } })
      }
      const last = batches.at(-1)
      if (last && last.ops.length + ops.length <= OPS_PER_COMMIT) {
        last.ops.push(...ops)
        last.ids.push(line.id)
      } else {
        batches.push({ ops, ids: [line.id] })
      }
    }
  }
  return batches
}

// What can be on the other side of a move from or to this place. Cash is its own
// kind for an account, but one of the sources for a card.
export const moveChoices = (accounts, place) =>
  moneyPlaces(accounts)
    .filter((p) => p.country === (place?.country || 'JP') && p.label !== place?.label)
    .filter((p) => p.kind !== 'cash' || place?.kind === 'card')
    .filter((p) => !(p.kind === 'card' && place?.kind === 'card'))
    .map((p) => p.label)

