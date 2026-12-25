// Comparing a bank file with what the app already holds. Pure: it reads
// records and returns a plan. Nothing here saves anything.
//
// One bank row can match one app entry, and the reverse. Only a match that is
// certain is preselected; everything else is asked.
import { buildHistory } from '../wallet'
import { unlinked } from '../accountView'
import { balanceAt } from '../balanceCheck'
import { cutoffFor } from '../balances'
import { categoryForMerchant, storeKey, storeProfiles } from '../stores'
import { cleanText } from './bankCsv'

export const SURE_DAYS = 3
export const ASK_DAYS = 7

// ---- What a bank row is ----------------------------------------------------

const WISE = /WISE|ワイズ/
const PAYPAY = /PAYPAY|ペイペイ/
const PASMO = /PASMO|パスモ/

// effect: what adding the row would do to your totals.
//   spending / income   counted
//   move                your own money changing place: never spending or income
//   payslip             joins the payslip's income: never a second income
//   refund              lowers the purchase it belongs to
export const KINDS = {
  opening: { label: 'Account opened', effect: 'none' },
  purchase: { label: 'Card purchase', effect: 'spending', adds: 'An expense' },
  bill: { label: 'Bill paid from the account', effect: 'spending', adds: 'An expense (bill)' },
  refund: { label: 'Card refund', effect: 'refund', adds: 'Lowers the purchase it refunds' },
  atmOut: { label: 'ATM withdrawal', effect: 'move', adds: 'Bank to cash' },
  atmIn: { label: 'ATM cash deposit', effect: 'move', adds: 'Cash to bank' },
  paypay: { label: 'PayPay top-up', effect: 'move', adds: 'Bank to PayPay' },
  pasmo: { label: 'PASMO top-up', effect: 'move', adds: 'Bank to PASMO' },
  wise: { label: 'Wise payment', effect: 'move', adds: 'A transfer with no family member and route "Not set"' },
  salary: { label: 'Salary', effect: 'payslip', adds: 'Joins the payslip' },
  bonus: { label: 'Bonus', effect: 'payslip', adds: 'Joins the bonus payslip' },
  fee: { label: 'Bank fee', effect: 'spending', adds: 'A bank fee' },
  cashback: { label: 'Debit cashback', effect: 'income', adds: 'A small income' },
  interest: { label: 'Interest', effect: 'income', adds: 'A small income' },
  person: { label: 'Transfer to or from a person', effect: 'ask' },
  transferIn: { label: 'Transfer received', effect: 'ask' },
  unknown: { label: 'Unknown type', effect: 'ask' },
}

// What to ask when the file alone cannot say. `options` are the answers.
const QUESTIONS = {
  cardC1: { text: 'This type (カードC1) looks like an ATM withdrawal. Is it?', options: ['ATM withdrawal', 'Something else'] },
  person: { text: 'Money to or from a person. What is it?', options: ['Loan', 'Shared cost', 'Something else'] },
  transferIn: { text: 'A transfer came in. What is it?', options: ['Part of a payslip', 'Reimbursement from work', 'From a person', 'Something else'] },
  payslip: { text: 'No payslip with this take-home pay was found. Link it to a payslip by hand, or add it.', options: ['Link to a payslip', 'Add as income'] },
  refund: { text: 'Which purchase does this refund belong to?', options: ['Pick the purchase', 'Count as income'] },
  unknown: { text: 'The app does not know this row type. What is it?', options: ['Spending', 'Income', 'My own money moving'] },
}

export function rowKind(row) {
  if (row.out === 0 && row.in === 0) return { kind: 'opening' }
  const t = row.type
  const name = cleanText(row.descRaw).toUpperCase()
  const out = row.out > 0
  if (t === 'デビット1' && out) return { kind: PASMO.test(name) ? 'pasmo' : 'purchase' }
  if (t === 'デビット3' && !out) return { kind: 'refund' }
  if (t === 'カード') return { kind: out ? 'atmOut' : 'atmIn' }
  if (t === 'カードC1' && out) return { kind: 'atmOut', ask: 'cardC1' }
  if (t === '給料' && !out) return { kind: 'salary' }
  if (t === '賞与' && !out) return { kind: 'bonus' }
  if (WISE.test(name) && out) return { kind: 'wise' }
  if (t.startsWith('口座振替') && out) {
    if (PAYPAY.test(name)) return { kind: 'paypay' }
    if (t === '口座振替3') return { kind: 'bill' }
  }
  if (t === '振込IB1') return { kind: 'person', ask: 'person' }
  if (t === '為替手数料' && out) return { kind: 'fee' }
  if (t === 'D現金還元' && !out) return { kind: 'cashback' }
  if (t === '利息' && !out) return { kind: 'interest' }
  if (t.startsWith('振込') && !out) return { kind: 'transferIn', ask: 'transferIn' }
  return { kind: 'unknown', ask: 'unknown' }
}

// ---- Names -------------------------------------------------------------------

export const aliasKey = (name) => cleanText(name).toUpperCase()

// The name to show: your alias when there is one, else the cleaned bank text.
// The original bank text stays on the row either way.
export function displayName(row, aliases = {}) {
  const alias = aliases[aliasKey(row.name)]
  return alias ? { name: alias, aliased: true } : { name: row.name, aliased: false }
}

const bare = (s) => storeKey(cleanText(s))
const agree = (a, b) => {
  const [x, y] = [bare(a), bare(b)]
  const min = /[\u0080-\uffff]/.test(x + y) ? 2 : 3
  return x.length >= min && y.length >= min && (x.includes(y) || y.includes(x))
}

// Entry kinds (from the account's history) that are the same thing as a row kind.
const SAME_THING = {
  atmOut: (e) => e.kind === 'withdrawal',
  atmIn: (e) => e.kind === 'adjust' && e.amount > 0,
  paypay: (e) => e.kind === 'adjust' && Boolean(e.record?.moveId) && PAYPAY.test(String(e.record.moveTo || '').toUpperCase()),
  pasmo: (e) => e.kind === 'recharge',
  wise: (e) => e.kind === 'transfer',
  salary: (e) => e.kind === 'income' && Boolean(e.record?.payslip) && e.record.payslip.kind !== 'bonus',
  bonus: (e) => e.kind === 'income' && e.record?.payslip?.kind === 'bonus',
  fee: (e) => e.kind === 'adjust' && e.amount < 0 && !e.record?.moveId,
  cashback: (e) => e.kind === 'income' || (e.kind === 'adjust' && e.amount > 0),
  interest: (e) => e.kind === 'income' || (e.kind === 'adjust' && e.amount > 0),
}

// Does the entry's name agree with the row? A shop needs its name (or your
// alias for it) in the entry; an ATM, top-up, transfer or salary agrees by
// being the same kind of thing.
export function nameAgrees(row, kind, entry, aliases = {}) {
  if (SAME_THING[kind]) return SAME_THING[kind](entry)
  if (kind !== 'purchase' && kind !== 'bill') return false
  if (entry.kind !== 'expense') return false
  const names = [displayName(row, aliases).name, row.name]
  return names.some((n) => entry.names.some((m) => agree(n, m)))
}

// ---- App entries -------------------------------------------------------------

const SOURCE = { e: 'expenses', i: 'income', t: 'transfers', tr: 'transfers', ae: 'accountEntries', r: 'recharges', rp: 'recharges', o: 'officeItems', w: 'withdrawals', wc: 'withdrawals', pass: 'passes' }
const UNEXPLAINED = /Unexplained/

const pad = (n) => String(n).padStart(2, '0')
export const dayOf = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
const dayNumber = (day) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) / 86400000
export const daysApart = (a, b) => Math.abs(dayNumber(a) - dayNumber(b))

// Everything the app holds for this account as signed entries (the same list
// its balance is built from), plus yen entries that name no account at all.
export function appEntries(account, data = {}, accounts = []) {
  const country = account.country || 'JP'
  const maps = Object.fromEntries([...new Set(Object.values(SOURCE))].map((s) => [s, new Map((data[s] || []).map((r) => [r.id, r]))]))
  const entry = (row, noAccount) => {
    const cut = row.id.indexOf('-')
    const source = SOURCE[row.id.slice(0, cut)]
    const record = row.record || maps[source]?.get(row.id.slice(cut + 1)) || null
    if (!record || !row.date || Number.isNaN(row.date.getTime()) || !row.amount) return null
    const names = [record.store, record.note, record.source, record.reason, record.recipient, row.label].filter((x) => typeof x === 'string' && x.trim())
    return {
      key: row.id,
      source,
      record,
      kind: row.kind,
      day: dayOf(row.date),
      at: row.date,
      amount: row.amount,
      label: record.store || row.label,
      category: record.category || null,
      names,
      noAccount,
      unexplained: names.some((n) => UNEXPLAINED.test(n)),
    }
  }
  const mine = buildHistory(account.label, { ...data, country, accounts }).map((r) => entry(r, false))
  const loose = unlinked(data, accounts)
    .filter((r) => r.country === country)
    .map((r) => entry(r, true))
  return [...mine, ...loose].filter(Boolean)
}

// ---- The plan ----------------------------------------------------------------

const sameSign = (a, b) => a > 0 === b > 0

// A category for a new purchase, from what you chose for that shop before.
export function suggestCategory(name, profiles) {
  const key = storeKey(name)
  const known = key && profiles.find((p) => storeKey(p.name) === key)
  return known?.category || categoryForMerchant(name) || null
}

// The purchase a refund belongs to: the same reference, in this file or in a
// purchase imported before. More than one refund can point at one purchase.
function refundOf(row, items, entries) {
  if (!row.ref) return { purchases: [] }
  const inFile = items.filter((i) => (i.kind === 'purchase' || i.kind === 'pasmo') && i.row.ref === row.ref && i.row.date <= row.date)
  const saved = entries.filter((e) => e.kind === 'expense' && e.record.bank?.ref === row.ref)
  return { purchases: [...inFile.map((i) => ({ item: i, amount: i.row.out })), ...saved.map((e) => ({ entry: e, amount: -e.amount }))] }
}

// groups:
//   sure      certain match, "Merge" preselected
//   ask       you decide (item.result and item.question say why)
//   new       nothing like it in the app, "Add new" preselected
//   imported  this exact row was imported before: nothing to do
//   before    dated before the account's starting balance: "Skip" preselected
//   none      moves no money (the row that opens the account)
export function planBankImport({ rows = [], account, data = {}, accounts = [], aliases = {}, imported = new Set() }) {
  const cutoff = cutoffFor(account)
  const cutoffDay = cutoff ? dayOf(cutoff) : null
  const all = appEntries(account, data, accounts)
  // An entry already joined to a row of this file by an earlier import is
  // spoken for: it is neither a match for another row nor "only in the app".
  const fps = new Set(rows.map((r) => r.fp))
  const linked = (e) => [e.record?.bank?.fp, ...(e.record?.bank?.fps || [])].some((fp) => fp && fps.has(fp))
  const entries = all.filter((e) => !e.unexplained && !linked(e))
  const profiles = storeProfiles(data.expenses || [])

  const items = rows.map((row) => {
    const { kind, ask } = rowKind(row)
    const shown = displayName(row, aliases)
    const item = { id: row.fp, row, kind, ask: ask || null, name: shown.name, aliased: shown.aliased, candidates: [], match: null, result: 'none', question: null, choice: null, category: null }
    if (kind === 'opening') return { ...item, group: 'none' }
    if (imported.has(row.fp)) return { ...item, group: 'imported' }
    if (cutoffDay && row.date < cutoffDay) return { ...item, group: 'before', choice: 'skip' }
    return { ...item, group: 'open' }
  })
  const open = items.filter((i) => i.group === 'open')

  // Every entry with the same amount, the same direction and a date within a week.
  const listed = new Map()
  for (const item of open) {
    item.candidates = entries
      .filter((e) => e.amount === item.row.signed && sameSign(e.amount, item.row.signed) && daysApart(e.day, item.row.date) <= ASK_DAYS)
      .sort((a, b) => daysApart(a.day, item.row.date) - daysApart(b.day, item.row.date))
    for (const e of item.candidates) listed.set(e.key, (listed.get(e.key) || 0) + 1)
  }

  // Sure: one candidate, nobody else wants it, close in date, and the name agrees.
  const taken = new Set()
  for (const item of open) {
    const [only] = item.candidates
    if (item.candidates.length !== 1 || listed.get(only.key) !== 1) continue
    if (daysApart(only.day, item.row.date) > SURE_DAYS || !nameAgrees(item.row, item.kind, only, aliases)) continue
    Object.assign(item, { group: 'sure', result: 'sure', match: only, choice: 'merge' })
    taken.add(only.key)
  }

  for (const item of open.filter((i) => i.group === 'open')) {
    if (item.candidates.length > 0) {
      const why = item.candidates.length > 1 ? 'several' : listed.get(item.candidates[0].key) > 1 ? 'shared' : daysApart(item.candidates[0].day, item.row.date) > SURE_DAYS ? 'date' : 'name'
      Object.assign(item, { group: 'ask', result: 'possible', why })
      continue
    }
    // Same thing, near date, different amount: shown, never merged by itself.
    const differs = entries.filter(
      (e) => !taken.has(e.key) && sameSign(e.amount, item.row.signed) && daysApart(e.day, item.row.date) <= SURE_DAYS && nameAgrees(item.row, item.kind, e, aliases)
    )
    if (differs.length > 0) {
      Object.assign(item, { group: 'ask', result: 'amountDiffers', candidates: differs })
      continue
    }
    if (item.kind === 'refund') {
      const { purchases } = refundOf(item.row, items, entries)
      if (purchases.length === 1 && item.row.in <= purchases[0].amount) Object.assign(item, { group: 'new', choice: 'add', refunds: purchases[0] })
      else Object.assign(item, { group: 'ask', question: QUESTIONS.refund, refundChoices: purchases })
      continue
    }
    if (item.kind === 'salary' || item.kind === 'bonus') {
      Object.assign(item, { group: 'ask', question: QUESTIONS.payslip })
      continue
    }
    if (item.ask) {
      Object.assign(item, { group: 'ask', question: QUESTIONS[item.ask] })
      continue
    }
    Object.assign(item, { group: 'new', choice: 'add' })
    if (item.kind === 'purchase' || item.kind === 'bill') item.category = suggestCategory(item.name, profiles) || (item.kind === 'bill' ? 'Bills' : null)
  }

  // Partial refunds of one purchase must not add up to more than it cost.
  const refunded = new Map()
  for (const item of open.filter((i) => i.refunds)) {
    const key = item.refunds.item?.id || item.refunds.entry?.key
    const total = (refunded.get(key) || 0) + item.row.in
    refunded.set(key, total)
    if (total > item.refunds.amount) Object.assign(item, { group: 'ask', choice: null, question: QUESTIONS.refund, refundChoices: [item.refunds], refunds: null })
  }

  const from = rows[0]?.date ?? null
  const to = rows.at(-1)?.date ?? null
  const wanted = new Set(open.flatMap((i) => i.candidates.map((e) => e.key)))
  // In the app, from this account, inside the file's dates, but not in the
  // file. Listed for you to look at. Never deleted.
  const onlyInApp = from
    ? entries.filter((e) => !e.noAccount && e.day >= from && e.day <= to && (!cutoffDay || e.day >= cutoffDay) && !taken.has(e.key) && !wanted.has(e.key))
    : []

  // "❓ Unexplained" fix-ups made by Reconcile. A new bank row may be the very
  // money one of them stood in for, which would count it twice. Each is shown
  // with the rows that may explain it; you reduce or remove it by hand.
  const fresh = open.filter((i) => i.group === 'new' || i.group === 'ask')
  const unexplained = all
    .filter((e) => e.unexplained && !e.noAccount)
    .map((e) => {
      const explains = fresh.filter((i) => sameSign(i.row.signed, e.amount) && i.row.date <= e.day)
      const exact = explains.filter((i) => i.row.signed === e.amount)
      const total = explains.reduce((s, i) => s + i.row.signed, 0)
      return { entry: e, explains, exact, coveredBy: Math.min(Math.abs(total), Math.abs(e.amount)) }
    })

  const count = (g) => items.filter((i) => i.group === g).length
  return {
    account,
    from,
    to,
    finalBalance: rows.at(-1)?.balance ?? null,
    cutoffDay,
    items,
    onlyInApp,
    unexplained,
    summary: { rows: rows.length, sure: count('sure'), ask: count('ask'), new: count('new'), imported: count('imported'), before: count('before'), onlyInApp: onlyInApp.length, unexplained: unexplained.length },
  }
}

// ---- Choices -----------------------------------------------------------------

// What will happen to a row: your choice, else the preselected one, else
// nothing yet (it still needs your answer).
//   { action: 'merge', keys: [entry keys] }    several keys only when you pick them by hand
//   { action: 'add', category?, answer? }
//   { action: 'payslip', key }                  several rows may link to one payslip
//   { action: 'skip' }
export function decisionFor(item, choices = {}) {
  const mine = choices[item.id]
  if (mine) return mine
  if (item.choice === 'merge') return { action: 'merge', keys: [item.match.key] }
  if (item.choice === 'add') return { action: 'add', category: item.category }
  if (item.choice === 'skip') return { action: 'skip' }
  return null
}

// Several entries can stand for one bank row only when they add up to it
// exactly, and only because you picked them.
export const addsUp = (item, picked = []) => picked.length > 0 && picked.reduce((s, e) => s + e.amount, 0) === item.row.signed

// What adding the chosen rows would count as. Money moving between your own
// accounts, and salary joining its payslip, add nothing to either total.
export function totalsAdded(plan, choices = {}) {
  let spending = 0
  let income = 0
  for (const item of plan.items) {
    const d = decisionFor(item, choices)
    if (d?.action !== 'add') continue
    const effect = KINDS[item.kind].effect
    if (effect === 'spending') spending += item.row.out
    else if (effect === 'income') income += item.row.in
    else if (effect === 'refund' && item.refunds) spending -= item.row.in
  }
  return { spending, income }
}

// ---- Balance check -----------------------------------------------------------

// The app's balance for the account after the import, beside the bank's own
// final balance. Nothing is ever added to force the two to agree: a difference
// is shown with what may cause it.
//   fixes: { [entry key]: { action: 'remove' } | { action: 'reduce', by } } for unexplained records
export function balancePreview(plan, { data = {}, accounts = [], choices = {}, fixes = {} } = {}) {
  if (!plan.to) return null
  const { account } = plan
  const place = { label: account.label, country: account.country || 'JP', kind: 'account' }
  const end = new Date(Number(plan.to.slice(0, 4)), Number(plan.to.slice(5, 7)) - 1, Number(plan.to.slice(8, 10)) + 1)
  const now = balanceAt(place, end, data, accounts)
  const entries = new Map(appEntries(account, data, accounts).map((e) => [e.key, e]))
  const counted = (e) => e && !e.noAccount && (!plan.cutoffDay || e.day >= plan.cutoffDay) && e.day <= plan.to

  let change = 0
  let waiting = { count: 0, total: 0 }
  let skipped = { count: 0, total: 0 }
  const payslips = new Set()
  for (const item of plan.items) {
    if (!['sure', 'ask', 'new'].includes(item.group)) continue
    const d = decisionFor(item, choices)
    if (!d) waiting = { count: waiting.count + 1, total: waiting.total + item.row.signed }
    else if (d.action === 'skip') skipped = { count: skipped.count + 1, total: skipped.total + item.row.signed }
    else {
      change += item.row.signed
      const replaced = d.action === 'merge' ? d.keys : d.action === 'payslip' && !payslips.has(d.key) ? [d.key] : []
      if (d.action === 'payslip') payslips.add(d.key)
      for (const key of replaced) if (counted(entries.get(key))) change -= entries.get(key).amount
    }
  }
  let fixed = 0
  for (const u of plan.unexplained) {
    const fix = fixes[u.entry.key]
    if (!fix || !counted(u.entry)) continue
    const size = Math.abs(u.entry.amount)
    const by = fix.action === 'remove' ? size : Math.min(size, Math.max(0, Number(fix.by) || 0))
    fixed += u.entry.amount < 0 ? by : -by
  }

  const after = now.amount + change + fixed
  const difference = plan.finalBalance - after
  const causes = []
  if (!now.known) causes.push('This account has no starting balance in the app.')
  if (waiting.count) causes.push(`${waiting.count} row${waiting.count === 1 ? '' : 's'} still need your answer.`)
  if (skipped.count) causes.push(`${skipped.count} row${skipped.count === 1 ? ' is' : 's are'} set to Skip.`)
  if (plan.onlyInApp.length) causes.push(`${plan.onlyInApp.length} entr${plan.onlyInApp.length === 1 ? 'y is' : 'ies are'} only in the app.`)
  const open = plan.unexplained.filter((u) => !fixes[u.entry.key] && counted(u.entry))
  if (open.length) causes.push(`${open.length} “Unexplained” record${open.length === 1 ? '' : 's'} may count the same money as new bank rows.`)
  if (plan.summary.before) causes.push('The starting balance may not be the bank’s balance on that day.')
  return { bank: plan.finalBalance, appNow: now.amount, after, difference, matches: difference === 0, causes: difference === 0 ? [] : causes, waiting, skipped }
}
