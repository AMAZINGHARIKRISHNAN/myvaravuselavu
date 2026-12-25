// Family members abroad: which rule applies, which transfers count, and
// whether a person can be claimed.
//
// Amounts and ages come from the year's rules (lib/tax/rules). A transfer is
// a record in the existing `transfers` collection with these optional fields:
//   taxPersonId         who received it (one person; money for one person
//                       never counts for another)
//   route               direct | nre | joint | cash. Missing = "Not set",
//                       which does not count until you review it.
//   taxOfficeConfirmed  { on: 'YYYY-MM-DD', note } — only for nre or joint
//   feeOnReceipt        true when the receipt itself shows the fee
//   receiptFileId, translationFileId, purpose, receivedOn
//   receiptChecks       { myName, receiverName, date, amount }
//   taxIgnore           true for a transfer that is not family support
// `date` is the day it was SENT, which decides the year. The caller marks
// `notFromJapan` on transfers that were not yen leaving Japan (lib/money
// transferKind), so rupees moved inside India never count.

export const ROUTES = {
  direct: { label: 'Direct from Japan (bank or registered transfer service)', counts: 'always' },
  nre: {
    label: 'Through my own Indian NRE account',
    counts: 'confirmed',
    warning: 'Proof likely to be rejected. Confirm with the tax office.',
  },
  joint: {
    label: 'Joint account',
    counts: 'confirmed',
    warning: 'A joint account does not show who received the money. Confirm with the tax office.',
  },
  cash: { label: 'Cash', counts: 'never', warning: 'Cash never counts.' },
}
export const UNSET_ROUTE = { label: 'Not set', counts: 'never', warning: 'Route not set. Review this transfer.' }

export const routeOf = (t) => (ROUTES[t?.route] ? t.route : 'unset')
export const routeInfo = (t) => ROUTES[t?.route] || UNSET_ROUTE

export const RECEIPT_CHECKS = [
  ['myName', 'your name'],
  ['receiverName', "the receiver's name"],
  ['date', 'the date'],
  ['amount', 'the amount'],
]

const PARENTS = new Set(['father', 'mother', 'grandfather', 'grandmother'])

const asDate = (v) => {
  if (!v) return null
  const d = typeof v.toDate === 'function' ? v.toDate() : new Date(v)
  return Number.isNaN(d.getTime()) ? null : d
}

// Year, month and day in Japan, whatever the phone's time zone.
const japanParts = (date) => {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(date)
    .reduce((acc, x) => ({ ...acc, [x.type]: Number(x.value) }), {})
  return { year: p.year, month: p.month, day: p.day }
}

export const sentYear = (t) => {
  const d = asDate(t?.date)
  return d ? japanParts(d).year : null
}

// Age on December 31 of the year. Japanese law counts a birthday as reached at
// the end of the day before it, so a person born on January 1 is already a
// year older on the December 31 before.
export function ageOnDec31(birth, year) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(birth || ''))
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || y > year) return null
  return year - y + (mo === 1 && d === 1 ? 1 : 0)
}

// Which rule applies to a person in a year.
//   band 'support'  30-69 abroad: needs the yearly minimum sent
//   band 'proof'    16-29 or 70+ (or a student / disability exception): proof only
//   band 'under16'  no income tax deduction; kept for resident tax
//   band 'unknown'  no date of birth yet
export function personRule(person, year, rules) {
  const dep = rules.incomeTax.dependents.value
  const abroad = rules.incomeTax.abroad.value
  const age = ageOnDec31(person?.birth, year)
  if (age === null) return { age: null, band: 'unknown', kind: null, target: null }
  if (age < dep.minAge) return { age, band: 'under16', kind: 'under16', target: null }
  const [s0, s1] = dep.specificAges
  let kind = 'general'
  if (age >= s0 && age <= s1) kind = 'specific'
  else if (age >= dep.elderlyAge) {
    kind = person?.livesWithMe && PARENTS.has(person?.relation) ? 'elderlyLivingTogether' : 'elderly'
  }
  const livesAbroad = person?.livesAbroad !== false
  const [a0, a1] = abroad.supportAges
  const excepted = abroad.exceptions.includes(person?.exception)
  if (livesAbroad && age >= a0 && age <= a1 && !excepted) {
    return { age, band: 'support', kind, target: abroad.minSupport }
  }
  return { age, band: 'proof', kind, target: null, excepted: excepted && age >= a0 && age <= a1 }
}

// How much of one transfer counts for one person in one year, and why.
export function transferCount(t, personId, year) {
  const no = (reason) => ({ amount: 0, counts: false, reason })
  if (!t || t.taxPersonId !== personId) return no('For someone else')
  if (t.planned) return no('Planned, not sent yet')
  if (t.notFromJapan) return no('Not sent from Japan in yen')
  if (t.taxIgnore) return no('Marked as not family support')
  const y = sentYear(t)
  if (y !== year) return no(y ? `Sent in ${y}` : 'No date sent')
  const route = routeInfo(t)
  if (route.counts === 'never') return no(route.warning)
  if (route.counts === 'confirmed' && !t.taxOfficeConfirmed?.on) return no(route.warning)
  const sent = Number(t.amountSent)
  if (!Number.isFinite(sent) || sent <= 0) return no('No amount')
  const fee = Math.max(0, Number(t.fee) || 0)
  // amountSent is the whole debit, fee included. The fee counts only when the
  // receipt itself shows it.
  const amount = Math.max(0, Math.round(sent - fee + (t.feeOnReceipt ? fee : 0)))
  return { amount, counts: amount > 0, reason: amount > 0 ? null : 'No amount' }
}

export function sentFor(personId, transfers, year) {
  const counted = []
  const excluded = []
  for (const t of transfers || []) {
    if (t?.taxPersonId !== personId) continue
    const c = transferCount(t, personId, year)
    if (c.counts) counted.push({ transfer: t, amount: c.amount })
    else excluded.push({ transfer: t, reason: c.reason })
  }
  return { total: counted.reduce((s, c) => s + c.amount, 0), counted, excluded }
}

// Months still open for sending in the year, counting the current one.
export function monthsLeft(year, today = new Date()) {
  const { year: y, month } = japanParts(today)
  if (y < year) return 12
  if (y > year) return 0
  return 12 - month + 1
}

// Rounded up to 1,000 yen, so following it always reaches the target.
export const suggestedMonthly = (remaining, months) =>
  remaining > 0 && months > 0 ? Math.ceil(remaining / months / 1000) * 1000 : 0

const yearEnded = (year, today) => japanParts(today).year > year
const yen = (n) => `¥${Math.round(n).toLocaleString('en-US')}`
const dayOf = (t) => {
  const d = asDate(t?.date)
  if (!d) return 'undated'
  const p = japanParts(d)
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`
}

// Documents for a person: attached, missing or not needed.
export function documentsStatus(person, counted = []) {
  const docs = person?.docs || {}
  const state = (v) => (v === 'not-needed' ? 'not needed' : v ? 'attached' : 'missing')
  return {
    relationship: state(docs.relationship),
    translation: state(docs.translation),
    receipts: counted.map(({ transfer }) => ({ id: transfer.id, day: dayOf(transfer), state: transfer.receiptFileId ? 'attached' : 'missing' })),
  }
}

// Ready to claim, Needs action, or Do not claim. Plans never make a person
// ready: only transfers already sent are counted.
export function claimStatus(person, transfers, year, rules, { today = new Date() } = {}) {
  const rule = personRule(person, year, rules)
  const sent = sentFor(person?.id, transfers, year)
  const name = person?.nickname || 'this person'
  const missing = []
  const ended = yearEnded(year, today)
  const left = monthsLeft(year, today)

  if (rule.band === 'unknown') {
    return { status: 'action', missing: [`Add ${name}'s date of birth`], rule, sent, remaining: null, monthly: 0 }
  }
  if (rule.band === 'under16') {
    return { status: 'no', missing: [], note: 'Under 16 on December 31: no income tax deduction. Kept for resident tax.', rule, sent, remaining: null, monthly: 0 }
  }

  let remaining = null
  if (rule.band === 'support') {
    remaining = Math.max(0, rule.target - sent.total)
    if (remaining > 0) {
      if (ended) {
        return {
          status: 'no',
          missing: [],
          note: `${yen(sent.total)} counted. ${yen(rule.target)} had to be sent by December 31, ${year}.`,
          rule,
          sent,
          remaining,
          monthly: 0,
        }
      }
      missing.push(`Send ${yen(remaining)} more by December 31`)
    }
  } else {
    const proof = sent.counted.some(({ transfer }) => transfer.receiptFileId) || (rule.excepted && person?.docs?.exception)
    if (!proof) {
      if (ended && !sent.counted.length && !rule.excepted) {
        return { status: 'no', missing: [], note: `No transfer counted for ${year}.`, rule, sent, remaining: null, monthly: 0 }
      }
      missing.push(rule.excepted ? 'Attach proof of study abroad or disability' : 'Attach one proof: a remittance receipt')
    }
  }

  const docs = documentsStatus(person, sent.counted)
  if (docs.relationship === 'missing') missing.push('Attach the relationship proof')
  docs.receipts.filter((r) => r.state === 'missing').forEach((r) => missing.push(`Attach the receipt for the ${r.day} transfer`))
  const unchecked = sent.counted.filter(({ transfer }) => RECEIPT_CHECKS.some(([k]) => transfer.receiptChecks?.[k] !== true))
  if (unchecked.length) {
    missing.push(`Check ${unchecked.length === 1 ? 'the receipt shows' : `${unchecked.length} receipts show`} your name, the receiver's name, the date and the amount`)
  }
  if (docs.translation === 'missing') missing.push('Attach the Japanese translation')
  // Ticked per year: a new year starts unticked.
  if (person?.incomeUnderLimit?.[year] !== true) {
    missing.push(`Confirm ${name}'s income is ${yen(rules.incomeTax.dependentIncomeLimit.value)} or less`)
  }

  return {
    status: missing.length ? 'action' : 'ready',
    missing,
    rule,
    sent,
    remaining,
    monthly: remaining ? suggestedMonthly(remaining, left) : 0,
    docs,
  }
}

export const STATUS_LABEL = { ready: 'Ready to claim', action: 'Needs action', no: 'Do not claim' }
