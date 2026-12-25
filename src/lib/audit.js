// Month-end audit: close the books. Add up everything, reconcile what the app
// thinks each balance is against what it actually is, log the bills that only
// you know (electricity, gas, water — combined some months, separate others),
// and record it all so the month is signed off and cross-checked.
import { houseItems } from './houseCosts'

// The bills that recur but vary — ticked per month, amounts typed in, because
// they're never quite the same. "Combined" covers the months the utility puts
// electricity and gas on one invoice.
export const COMMON_BILLS = [
  { key: 'rent', label: 'Rent', emoji: '🏠' },
  { key: 'electricity', label: 'Electricity', emoji: '⚡' },
  { key: 'gas', label: 'Gas', emoji: '🔥' },
  { key: 'elec_gas', label: 'Electricity + Gas (combined)', emoji: '⚡', combined: true },
  { key: 'water', label: 'Water', emoji: '💧' },
  { key: 'internet', label: 'Internet', emoji: '🌐' },
  { key: 'mobile', label: 'Mobile / phone', emoji: '📱' },
  { key: 'subscriptions', label: 'Subscriptions', emoji: '📺' },
]


// What this month already has for each bill on the list, so closing the month
// never logs a bill a second time: one uploaded on the House page, one logged
// by hand, or rent the payslip already took. → { [key]: houseItems() rows }.
// The rows come from the month's expenses and payslips the caller passes in.
export function alreadyLogged({ expenses = [], slips = [] } = {}) {
  const items = houseItems({ expenses, slips })
  const out = {}
  for (const bill of COMMON_BILLS) {
    const kinds = bill.key === 'elec_gas' ? ['electricity', 'gas'] : [bill.key]
    const found = items.filter((i) => kinds.includes(i.kind))
    if (found.length) out[bill.key] = found
  }
  return out
}

// Sum of the ticked bills that carry a real amount.
export function billsTotal(rows = []) {
  return rows
    .filter((r) => r.checked)
    .reduce((s, r) => s + (parseFloat(r.amount) || 0), 0)
}

// The bills ready to be logged as expenses: ticked, positive amount.
export function billsToLog(rows = []) {
  return rows
    .filter((r) => r.checked && (parseFloat(r.amount) || 0) > 0)
    .map((r) => ({ label: r.label, amount: parseFloat(r.amount) || 0 }))
}

// Every ticked bill as ONE list of writes, so they land together or not at
// all. Logging them one at a time meant a failure half-way left some posted,
// and the retry posted those again.
export function billOps(rows = [], { paidFrom = 'Cash', date, monthLabel = '' } = {}) {
  return billsToLog(rows).map((b) => ({
    op: 'set',
    name: 'expenses',
    data: {
      amount: b.amount,
      category: 'Bills',
      country: 'JP',
      paymentMethod: paidFrom,
      store: b.label,
      note: `${monthLabel} bill`.trim(),
      date,
    },
  }))
}

// ---- Closing the month ------------------------------------------------------
//
// The record keeps only what the audit screen reads back: which bills you had
// (to pre-tick next month) and the month's totals at the moment you closed it
// (to tell you later if the month changed underneath them). Balances are not
// kept — the ones on hand are TODAY's, and filing them as a past month's
// closing figures was a false record.

// One record per month, under a fixed id, so closing again replaces it.
export const auditId = (monthKey) => `audit-${monthKey}`

export function auditRecord({ monthKey, billRows = [], totals = {}, closedAt = new Date(), date }) {
  return {
    monthKey,
    billKeys: billRows.filter((r) => r.checked).map((r) => r.key),
    income: totals.income ?? 0,
    expenses: totals.expenses ?? 0,
    transfers: totals.transfers ?? 0,
    saved: totals.saved ?? 0,
    closedAt,
    date: date ?? closedAt,
  }
}

const at = (v) => {
  if (!v) return 0
  const d = typeof v.toDate === 'function' ? v.toDate() : new Date(v)
  return Number.isNaN(d.getTime()) ? 0 : d.getTime()
}

// The latest close of a month. Months closed before the fixed id existed may
// have several records; the newest is the one that counts.
export function latestAudit(audits = [], monthKey) {
  return (
    audits
      .filter((a) => a.monthKey === monthKey)
      .sort((a, b) => at(b.closedAt ?? b.createdAt ?? b.date) - at(a.closedAt ?? a.createdAt ?? a.date))[0] ||
    null
  )
}

// Has the month moved since it was closed? A back-dated expense or a late
// income changes a month that was already signed off; this is how you hear of
// it. Old records without totals can't be compared, so they never claim it.
export function changedSinceClose(audit, totals = {}) {
  if (!audit || !Number.isFinite(audit.saved)) return false
  return ['income', 'expenses', 'transfers'].some(
    (k) => Math.abs((totals[k] ?? 0) - (audit[k] ?? 0)) >= 1
  )
}
