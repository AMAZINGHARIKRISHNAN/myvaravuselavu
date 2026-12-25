// Does the app agree with the balance printed on the picture?
//
// A history that shows a balance is the best check there is: if the app ends on
// the same figure, nothing is missing and nothing is in twice. So after the
// lines are sorted out, the two are compared as of the newest day on the
// picture, counting the lines that are ticked as if they were already saved.
//
// "As of that day" matters. What you logged after it is not on the picture yet
// (a bank books a card payment days later), so it is left out of both sides.
import { cutoffFor } from './balances'
import { keyToDate } from './commuteMode'
import { formatByCountry } from './format'
import { PAYPAY_POINTS, fromBalances, isPayPay, lineOps, same, showDay, signed } from './statementPlan'
import { buildHistory, cardAnchor } from './wallet'

const round = (n) => Math.round(n * 100) / 100
const lineKey = (l) => `${l.date}|${l.time || ''}|${l.amount}|${l.balance}`

const dayAfter = (key) => {
  const d = keyToDate(key)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)
}

// The balance at the end of the newest day shown, or null when no picture says.
// The figure beside the newest line is used first. The one at the top of the
// screen belongs to the newest line too, so it stands in when lines have none.
export function pictureBalance(pictures) {
  const found = []
  for (const { lines, balance } of pictures) {
    const dated = lines.filter((l) => l.date)
    const newestFirst = fromBalances(dated).oldestFirst ? [...dated].reverse() : dated
    const ends = newestFirst.filter((l, i) => l.date !== newestFirst[i - 1]?.date)
    if (ends.length === 0) continue
    const top = ends[0].balance == null && balance != null
    const line = top ? ends[0] : ends.find((l) => l.balance != null)
    if (line) found.push({ date: line.date, amount: top ? balance : line.balance, line, rest: newestFirst.slice(newestFirst.indexOf(line) + 1) })
  }
  const newest = found.map((f) => f.date).sort().at(-1)
  const last = found.filter((f) => f.date === newest)
  // Two pictures of one day: the one that starts further down is the older one.
  const below = new Set(last.flatMap((f) => f.rest.map(lineKey)))
  const ends = last.length > 1 ? last.filter((f) => !below.has(lineKey(f.line))) : last
  // Pictures that do not overlap leave it open which came last. Say nothing.
  if (ends.length === 0 || ends.some((e) => !same(e.amount, ends[0].amount))) return null
  return { date: ends[0].date, amount: ends[0].amount }
}

const isSource = (account, place) => account.label === place.label && (account.country || 'JP') === place.country

// What the app holds in a place at a moment: the balance you set, then every
// record after it. For a moment BEFORE the one you set it at, the records in
// between are taken off again.
export function balanceAt(place, moment, data = {}, accounts = []) {
  const recharges = data.recharges || []
  const account = accounts.find((a) => isSource(a, place))
  const anchor = place.kind === 'card' ? cardAnchor(place.label, recharges) : null
  const known = place.kind === 'card' ? Boolean(anchor) : account?.openingBalance != null
  const since = (place.kind === 'card' ? anchor?.since : cutoffFor(account)) || new Date(0)
  // An older "set balance" is a correction, not money that moved.
  const corrections = new Set(recharges.filter((r) => r.setTo != null).map((r) => `r-${r.id}`))
  let amount = (place.kind === 'card' ? anchor?.opening : account?.openingBalance) ?? 0
  for (const r of buildHistory(place.label, { ...data, country: place.country, accounts })) {
    if (!r.date || Number.isNaN(r.date.getTime()) || corrections.has(r.id)) continue
    if (r.date >= since && r.date < moment) amount += r.amount
    else if (r.date < since && r.date >= moment) amount -= r.amount
  }
  return { amount: round(amount), known, since }
}

// The records as they will be once every ticked line is saved. Built from the
// very writes the Add button makes, so both sides of a move are in it.
const SOURCE_OF = { pasmoRecharges: 'recharges' }
function withTicked(data, groups, accounts, now) {
  const next = { ...data }
  let n = 0
  for (const { place, lines } of groups) {
    for (const line of lines) {
      if (!line.pick || line.problem) continue
      for (const op of lineOps(line, place, { accounts, now })) {
        const key = SOURCE_OF[op.name] || op.name
        const list = next[key] || []
        // Money back changes or removes a payment that is already saved.
        if (op.op === 'update') next[key] = list.map((r) => (r.id === op.id ? { ...r, ...op.data } : r))
        else if (op.op === 'delete') next[key] = list.filter((r) => r.id !== op.id)
        else next[key] = [...list, { id: `ticked-${n++}`, ...op.data }]
      }
    }
  }
  return next
}

// One record or line that explains the whole difference, in words, or ''.
function explain(group, diff, date, since) {
  const { country, lines, rows = [] } = group
  const show = (amount) => formatByCountry(Math.abs(amount), country)
  const first = lines.map((l) => l.date).filter(Boolean).sort()[0]
  const missing = lines.find(
    (l) =>
      ['new', 'check', 'skip'].includes(l.status) && !l.cancelled && !(l.pick && !l.problem) && l.date && l.date <= date && same(signed(l), -diff)
  )
  if (missing) return `“${missing.shop || missing.text}” (${show(missing.amount)}, ${showDay(missing.date)}) is on the picture but not in the app.`
  const extra = rows.find((r) => !r.used && !r.paidAs && r.date >= since && r.key >= first && r.key <= date && same(r.amount, diff))
  if (extra) return `“${extra.label}” (${show(extra.amount)}, ${showDay(extra.key)}) is in the app but not on the picture.`
  const asUpi = lines.filter((l) => l.status === 'logged' && l.paidAs === 'UPI').length
  if (asUpi > 0) return `${asUpi} of these ${asUpi === 1 ? 'is' : 'are'} saved as “UPI”, which does not lower this account.`
  return ''
}

// { [app]: { date, picture, app, diff, known, waiting, hint } } for every group
// whose pictures show a balance. `diff` is how much too much the app has, and
// `waiting` says that ticked lines are counted but not saved yet.
export function checkBalances(groups, { pictures = [], data = {}, accounts = [], now = new Date() } = {}) {
  const after = withTicked(data, groups, accounts, now)
  const waiting = groups.some((g) => g.lines.some((l) => l.pick && !l.problem))
  const found = {}
  for (const group of groups) {
    if (!group.place || group.place.kind === 'method') continue
    const shown = pictureBalance(pictures.filter((p) => p.app === group.app))
    if (!shown) continue
    const ours = balanceAt(group.place, dayAfter(shown.date), after, accounts)
    const diff = round(ours.amount - shown.amount)
    found[group.app] = {
      date: shown.date,
      picture: shown.amount,
      app: ours.amount,
      diff,
      known: ours.known,
      waiting,
      hint: ours.known && diff !== 0 ? explain(group, diff, shown.date, ours.since) : '',
    }
  }
  return found
}

// PayPay Points on the picture against the app's, or null when no PayPay
// picture shows them. The app's are the store points kept under PayPay, with
// the ticked lines counted as if saved. Points have no running balance to date
// them by, so the newest picture read is the one believed.
export function pointsCheck(groups, { pictures = [], data = {}, accounts = [], now = new Date() } = {}) {
  const group = groups.find((g) => g.app === 'paypay' && isPayPay(g.place?.label))
  const shown = pictures.filter((p) => p.app === 'paypay' && p.points != null).at(-1)
  if (!group || !shown) return null
  const after = withTicked(data, groups, accounts, now)
  const app = (after.storePoints || []).filter((e) => e.store === PAYPAY_POINTS).reduce((s, e) => s + (e.amount || 0), 0)
  const waiting = groups.some((g) => g.lines.some((l) => l.pick && !l.problem))
  return { picture: shown.points, app, diff: app - shown.points, waiting }
}

// The one entry that makes the app's PayPay Points match the picture.
export const pointsFix = (check, now = new Date()) => [
  { op: 'set', name: 'storePoints', data: { store: PAYPAY_POINTS, amount: -check.diff, date: now, note: 'Set to match PayPay' } },
]

// The writes that make the app start again from the picture's balance, and the
// ones that take that back. An account keeps the balance in Settings; a card
// keeps it as a "set balance" record, whose id is only known once it is queued.
export function balanceFix(check, place, { data = {}, accounts = [], now = new Date() } = {}) {
  const end = dayAfter(check.date)
  const at = end > now ? now : end
  if (place.kind !== 'card') {
    const write = (change) => ({
      op: 'update',
      name: 'profile',
      id: 'settings',
      data: { accounts: accounts.map((a) => (isSource(a, place) ? { ...a, ...change } : a)) },
    })
    return {
      ops: [write({ openingBalance: check.picture, openingBalanceAt: at.toISOString() })],
      undo: () => [write({})],
    }
  }
  // The newest "set balance" wins. If you set one after the picture's day, this
  // one has to be newer still, so it carries what moved in between.
  const { since } = balanceAt(place, at, data, accounts)
  const late = since > at
  const moved = late ? balanceAt(place, now, data, accounts).amount - balanceAt(place, at, data, accounts).amount : 0
  const setTo = round(check.picture + moved)
  return {
    ops: [{
      op: 'set',
      name: 'pasmoRecharges',
      data: {
        card: place.label,
        amount: round(-check.diff),
        setTo,
        paidFrom: null,
        date: late ? now : at,
        note: `Balance set to ${formatByCountry(setTo, place.country)}`,
      },
    }],
    undo: (ids) => ids.map((id) => ({ op: 'delete', name: 'pasmoRecharges', id })),
  }
}

