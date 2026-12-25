// History, one place at a time: MUFG only, PayPay only, Cash only.
//
// Built on buildHistory and balanceAt, the very rules the Wallet balance and
// the screenshot check use. So what History shows for an account is always
// what made its Wallet balance, and the month adds up on screen:
//
//   balance at the start + money in − money out = balance at the end
//
// Records that name no account move no balance at all. They are listed apart
// (`unlinked`), because they are the usual reason an account does not tally.
import { buildHistory, PREPAID_CARDS } from './wallet'
import { moneyPlaces } from './moveMoney'
import { balanceAt } from './balanceCheck'
import { NON_ACCOUNT_PAYMENT_METHODS } from './constants'
import { countryOf, transferEnds } from './money'
import { toDate } from './format'

export const UNLINKED = 'unlinked'

const round = (n) => Math.round(n * 100) / 100

// Your accounts, cash and the cards you load yourself, and a company card once
// it has been used.
export function historyPlaces(accounts = [], expenses = []) {
  const places = moneyPlaces(accounts)
  const used = new Set(expenses.map((e) => e.paymentMethod))
  for (const card of PREPAID_CARDS) {
    if (card.company && used.has(card.name)) places.push({ key: `card:${card.name}`, label: card.name, country: 'JP', kind: 'card' })
  }
  return places
}

// Two piles of cash share a name; the rupee one says so.
export const placeName = (place) => (place.kind === 'cash' && place.country === 'IN' ? 'Cash ₹' : place.label)

// One place between `from` (inclusive) and `to` (exclusive): its movements,
// newest first, what came in and went out, and the balance at both ends. The
// balances are null where the app cannot know them: an account whose balance
// was never set, and cash, which is checked by counting it.
export function placeMonth(place, { data = {}, accounts = [], from = new Date(0), to = new Date(8.64e15) } = {}) {
  const records = new Map((data.expenses || []).map((e) => [`e-${e.id}`, e]))
  const rows = buildHistory(place.label, { ...data, country: place.country, accounts })
    .filter((r) => r.date && !Number.isNaN(r.date.getTime()) && r.date >= from && r.date < to)
    .map((r) => {
      // A purchase is known by its shop: buildHistory names it by its category.
      const e = records.get(r.id)
      if (!e) return r
      const label = e.note?.trim() || e.store || e.category || r.label
      return { ...r, label, detail: label !== e.category ? e.category || '' : '' }
    })
    .sort((a, b) => b.date - a.date)
  const moneyIn = round(rows.filter((r) => r.amount > 0).reduce((s, r) => s + r.amount, 0))
  const moneyOut = round(rows.filter((r) => r.amount < 0).reduce((s, r) => s - r.amount, 0))

  const tracked = place.kind !== 'cash'
  const start = tracked ? balanceAt(place, from, data, accounts) : null
  const end = tracked ? balanceAt(place, to, data, accounts) : null
  const known = Boolean(start?.known)
  return {
    rows,
    moneyIn,
    moneyOut,
    start: known ? start.amount : null,
    end: known ? end.amount : null,
  }
}

// Money that moved but names no account the app keeps, so no balance shows it:
// spending with no card (or only “UPI”, which holds no money), income that
// landed nowhere, and money sent home with no account it left from.
export function unlinked({ expenses = [], income = [], transfers = [] } = {}, accounts = [], { from = new Date(0), to = new Date(8.64e15) } = {}) {
  const labels = new Set(accounts.map((a) => a.label))
  const payers = new Set([...labels, ...NON_ACCOUNT_PAYMENT_METHODS.filter((m) => m !== 'UPI')])
  const dated = (r) => {
    const d = toDate(r.date)
    return d && !Number.isNaN(d.getTime()) && d >= from && d < to ? d : null
  }
  const rows = []
  for (const e of expenses) {
    const date = dated(e)
    // A friend paid your share of a group bill: nothing left your accounts.
    if (!date || payers.has(e.paymentMethod) || (e.groupEntryId && !e.paymentMethod)) continue
    rows.push({
      id: `e-${e.id}`, kind: 'expense', record: e, date,
      label: e.note?.trim() || e.store || e.category || 'Expense',
      amount: -(e.amount || 0), country: countryOf(e),
      why: !e.paymentMethod ? 'No card or account' : e.paymentMethod === 'UPI' ? '“UPI” holds no money' : `“${e.paymentMethod}” is not in your Wallet`,
    })
  }
  for (const r of income) {
    const date = dated(r)
    if (!date || (r.account && (labels.has(r.account) || r.account === 'Cash'))) continue
    rows.push({
      id: `i-${r.id}`, kind: 'income', record: r, date,
      label: r.note?.trim() || r.source || 'Income',
      amount: r.amount || 0, country: r.country || 'JP',
      why: r.account ? `“${r.account}” is not in your Wallet` : 'No account it landed in',
    })
  }
  for (const t of transfers) {
    const date = dated(t)
    if (!date || (t.fromAccount && labels.has(t.fromAccount))) continue
    rows.push({
      id: `t-${t.id}`, kind: 'transfer', record: t, date,
      label: t.recipientDetails?.trim() || 'Money sent',
      amount: -(t.amountSent || 0), country: transferEnds(t, accounts).from,
      why: t.fromAccount ? `“${t.fromAccount}” is not in your Wallet` : 'No account it left from',
    })
  }
  return rows.sort((a, b) => b.date - a.date)
}
