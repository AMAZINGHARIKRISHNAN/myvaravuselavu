// One rule for every total in the app: yen and rupees are different money and
// are never added together.
//
// Records carry a `country` ('JP' | 'IN'); anything written before that field
// existed is yen, which is why the fallback is 'JP' everywhere. Screens that
// show a ¥ figure sum only JP records, and show any rupee side as its own
// number — that's what stops the dashboard, the wallet and the charts from
// disagreeing about the same month.
import { NON_ACCOUNT_PAYMENT_METHODS, methodCountry } from './constants'
import { parseDateInput } from './format'

export const HOME_COUNTRY = 'JP'

// A record's currency, decided by the method that paid for it whenever that
// method can only be one thing.
//
// Edenred, Pasmo and nimoca are yen. UPI is rupees. That is a fact about the
// card, not a preference stored on the record — so a stored country that
// contradicts it is corrupt data, and reading it back would be repeating the
// mistake. Records saved before the entry flow enforced this (a ¥900 lunch
// filed as ₹900 because the previous expense happened to be Indian) therefore
// come out right everywhere without anyone editing them.
//
// Cash and bank accounts are untouched: cash genuinely holds both, and an
// account's country can be changed by the user, so its records keep their own.
// `paidWith` is checked as well as `paymentMethod`: an office claim names the
// card it was fronted with in a different field, and "Edenred is yen" cannot
// depend on which field happened to name it.
export const countryOf = (record) =>
  methodCountry(record?.paymentMethod) ||
  methodCountry(record?.paidWith) ||
  record?.country ||
  HOME_COUNTRY

export const inCountry = (records = [], country = HOME_COUNTRY) =>
  records.filter((r) => countryOf(r) === country)

// Sum one currency's worth of records. `pick` reads the amount so the same
// helper works for expenses (`amount`), transfers (`amountSent`) and anything
// else with its own field name.
export function sumIn(records = [], country = HOME_COUNTRY, pick = (r) => r.amount) {
  return records.reduce((sum, r) => (countryOf(r) === country ? sum + (pick(r) || 0) : sum), 0)
}

// Totals per category, for one currency — budgets are set in yen, so rupee
// spending must never eat into them.
export function sumByCategory(records = [], country = HOME_COUNTRY) {
  const totals = {}
  for (const r of records) {
    if (countryOf(r) !== country) continue
    totals[r.category] = (totals[r.category] || 0) + (r.amount || 0)
  }
  return totals
}

// Which country a record belongs to when it's tied to an account: the account's
// own country decides. Used when writing income so the record knows whether it
// is yen or rupees, rather than every screen having to guess later.
export function countryForAccount(accounts = [], label) {
  if (!label || label === 'Cash') return HOME_COUNTRY
  return accounts.find((a) => a.label === label)?.country || HOME_COUNTRY
}

// The places that can pay for something priced in ONE currency.
//
// Every "paid from" picker in the app used to list every account, so a ¥3,000
// Pasmo top-up could be funded from an Indian account — ₹3,000 left the bank,
// ¥3,000 landed on the card, and the difference was money the app invented.
// Nothing downstream could catch it either: a top-up carries no country of its
// own, so both halves looked perfectly ordinary on their own screens.
//
// Cash comes first because it holds both currencies and always qualifies.
export function fundingSources(accounts = [], country = HOME_COUNTRY) {
  return [
    'Cash',
    ...accounts.filter((a) => (a.country || HOME_COUNTRY) === country).map((a) => a.label),
  ]
}

// Every way of PAYING for something priced in one currency: the accounts that
// hold it, plus the non-account methods that can (UPI is rupees, the transit
// and meal cards are yen, cash is both).
//
// fundingSources answers a narrower question — what can fund a yen top-up or a
// pass, where a prepaid card is the destination and never the source. This one
// is for buying things, so the cards belong in it.
export function paymentMethodsFor(accounts = [], country = HOME_COUNTRY) {
  return [
    ...accounts.filter((a) => (a.country || HOME_COUNTRY) === country).map((a) => a.label),
    ...NON_ACCOUNT_PAYMENT_METHODS.filter((m) => (methodCountry(m) ?? country) === country),
  ]
}

// ---- Transfers ------------------------------------------------------------
//
// `amountSent` is in the currency of the account the money LEFT. Records from
// before transfers named their source have no fromAccount, and those were yen.
// A transfer to someone else (no toAccount) lands in India — that is what the
// Transfers page is for — as does one into an account the app no longer knows.
//
// New records store fromCountry/toCountry, so they read correctly even when
// the caller has no accounts list to look the labels up in.
export function transferEnds(t, accounts = []) {
  const countryOfAccount = (label) => {
    const a = label ? accounts.find((x) => x.label === label) : null
    return a ? a.country || HOME_COUNTRY : null
  }
  return {
    from: t?.fromCountry || countryOfAccount(t?.fromAccount) || HOME_COUNTRY,
    to: t?.toCountry || countryOfAccount(t?.toAccount) || 'IN',
  }
}

// What a transfer was, for every total that counts "sent home":
//   'sent'     yen leaving Japan for India — the only kind that is sent home
//   'incoming' your own rupees coming back into a Japanese account
//   'internal' your own money between two accounts in one currency
//   'paid'     money to someone else without changing currency (e.g. rupees
//              from an Indian account to family)
export function transferKind(t, accounts = []) {
  const { from, to } = transferEnds(t, accounts)
  if (from === HOME_COUNTRY && to !== HOME_COUNTRY) return 'sent'
  if (!t?.toAccount) return 'paid'
  return from === to ? 'internal' : 'incoming'
}

// The yen sent home, as records. Their amountSent is always yen.
export const sentHome = (transfers = [], accounts = []) =>
  transfers.filter((t) => transferKind(t, accounts) === 'sent')

// Your average JPY → INR rate. A same-currency move has no real rate, and a
// rate of zero means "not filled in", so neither may drag the average.
export function averageSendRate(transfers = [], accounts = []) {
  const rates = sentHome(transfers, accounts)
    .map((t) => t.exchangeRate)
    .filter((r) => Number.isFinite(r) && r > 0)
  return rates.length ? rates.reduce((s, r) => s + r, 0) / rates.length : 0
}

// ---- Form input ------------------------------------------------------------

// A number typed into a form, or null when it is blank or not a number.
export function amountFrom(value) {
  if (value === '' || value === null || value === undefined) return null
  const n = typeof value === 'number' ? value : parseFloat(value)
  return Number.isFinite(n) ? n : null
}

export const isValidDate = (d) => d instanceof Date && !Number.isNaN(d.getTime())

// A date from <input type="date">, or null when it is empty or unreadable —
// never an Invalid Date that only fails later, inside the upload.
export function dateFrom(str) {
  if (!str) return null
  try {
    const d = parseDateInput(str)
    return isValidDate(d) ? d : null
  } catch {
    return null
  }
}

// Checks a transfer form and returns what to store, or the reason it can't be.
// Same currency at both ends means nothing was converted: what left arrived.
export function checkTransfer({ sent, received, rate, fee, date, sameCurrency = false }) {
  const amountSent = amountFrom(sent)
  if (!(amountSent > 0)) return { ok: false, reason: 'Enter the amount sent — more than zero.' }
  const amountReceived = sameCurrency ? amountSent : amountFrom(received)
  if (!(amountReceived > 0)) return { ok: false, reason: 'Enter the amount received — more than zero.' }
  const feeNum = amountFrom(fee) ?? 0
  if (feeNum < 0 || feeNum > amountSent) {
    return { ok: false, reason: 'The fee must be between zero and the amount sent.' }
  }
  const typedRate = sameCurrency ? null : amountFrom(rate)
  if (typedRate !== null && !(typedRate > 0)) {
    return { ok: false, reason: 'The exchange rate must be more than zero, or left blank.' }
  }
  if (!isValidDate(date)) return { ok: false, reason: 'Pick the date it was sent.' }
  return {
    ok: true,
    amountSent,
    amountReceived,
    exchangeRate: sameCurrency ? 1 : (typedRate ?? amountReceived / amountSent),
    fee: feeNum,
  }
}

// The month's headline numbers, from records already scoped to the month.
//
// THE one derivation of "what came in, what went out, what I sent home". It
// used to live in the audit page's helper while the dashboard, the review and
// the charts each rolled their own — four versions of one number, free to
// drift, and they had. The review page's summed rupees and yen together, so an
// Indian group settlement of ₹4,000 counted as ¥4,000 of income and inflated
// the month's savings by the difference.
//
// YEN ONLY, on both sides, through the same countryOf every other total uses.
// Income can genuinely be rupees — settling up in an Indian shared group books
// income in that group's currency — so it must be filtered exactly like
// spending, not assumed.
//
// Transfers count only when yen was sent home (see transferKind). A move
// between your own accounts is not money leaving, and a transfer out of an
// Indian account is rupees, whose amountSent must never be read as yen. Pass
// `accounts` so records saved before transfers stored their countries can be
// classified. `savingsRate` is null rather than 0 when nothing came in,
// because "no income" is not a rate of zero.
export function monthTotals({ income = [], expenses = [], transfers = [], accounts = [] } = {}) {
  const totalIncome = sumIn(income, HOME_COUNTRY)
  const totalExpenses = sumIn(expenses, HOME_COUNTRY)
  const totalTransfers = sentHome(transfers, accounts).reduce((s, t) => s + (t.amountSent || 0), 0)
  const saved = totalIncome - totalExpenses - totalTransfers
  return {
    income: totalIncome,
    expenses: totalExpenses,
    transfers: totalTransfers,
    saved,
    savingsRate: totalIncome ? saved / totalIncome : null,
  }
}
