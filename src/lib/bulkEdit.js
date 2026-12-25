// Correcting a field on many records at once, from the list they are in.
//
// A row logged without a payment method reads "Food · — · JP" in History and
// there was no way to answer the dash except by opening each record in turn.
// Imported rows and older entries arrive like that in bulk, which is exactly
// when opening them one at a time is worst.
//
// THE CURRENCY COMES WITH THE CARD. Naming the method is not a cosmetic fix: it
// is what decides which currency a record counts as, so the two are written
// together and never separately. sourceCountry is the app's single answer to
// "what currency is this?" — the same function the entry sheet and the auditor
// use.
import { sourceCountry } from './currencyAudit'
import { countryOf } from './money'

// The ops for putting one payment method on many expenses.
//
// The country rides along ONLY where the method settles it. Cash holds both
// currencies and answers null, and writing a country from a method that cannot
// name one would be inventing an answer — the record keeps whatever it had.
export function setMethodOps(records = [], method, accounts = []) {
  const label = String(method || '').trim()
  if (!label) return []
  const country = sourceCountry(label, accounts)

  const seen = new Set()
  const ops = []
  for (const record of records) {
    const id = record?.id
    if (!id || seen.has(id)) continue
    seen.add(id)
    ops.push({
      op: 'update',
      name: 'expenses',
      id,
      data: country ? { paymentMethod: label, country } : { paymentMethod: label },
    })
  }
  return ops
}

// Which of these would change currency, and from what to what.
//
// Said before it happens. Assigning a rupee account to records filed as yen is
// a legitimate correction — it may be exactly what is being fixed — but it
// moves historical figures between two totals that must never be added up
// together, and that is not something to discover afterwards.
export function currencyChanges(records = [], method, accounts = []) {
  const country = sourceCountry(String(method || '').trim(), accounts)
  if (!country) return { count: 0, to: null }
  const moving = records.filter((r) => r && countryOf(r) !== country)
  return { count: moving.length, to: country }
}

// Records in this list with no payment method on them at all.
export const missingMethod = (records = []) => records.filter((r) => r && !r.paymentMethod)

// ---- Deleting a record, and everything that points at it -------------------
//
// ONE op list, so the record and its links leave in one outbox commit — on the
// phone at once and offline too. The cleanup used to run only after the server
// confirmed the delete, so offline it never ran at all, and a deleted commute
// expense left a claimable trip behind.
//
// `linked` holds the collections that can point back at the record — orders,
// claims, windfalls, officeItems, passes — each null while it is not loaded yet.
//
// A delete is always safe in a batch: deleting a missing doc does nothing. An
// UPDATE to a missing doc fails the whole batch, so updates go in `ops` only
// for docs actually seen. A link the record itself names, in a collection not
// loaded yet, goes to `loose` instead — sent on its own, so if that doc is gone
// the record is still deleted.
const RESET_CLAIM = {
  status: 'approved',
  incomeId: null,
  receivedVia: null,
  paidAt: null,
  repaidEntryId: null,
  shortfallExpenseId: null,
}

// What a paid claim booked besides its income: the credit for costs you had
// fronted, and the expense for any part the office did not pay back. Deletes
// are always safe in a batch, so these go straight in.
const claimBookingDeletes = (claim) => [
  ...(claim?.repaidEntryId ? [{ op: 'delete', name: 'accountEntries', id: claim.repaidEntryId }] : []),
  ...(claim?.shortfallExpenseId ? [{ op: 'delete', name: 'expenses', id: claim.shortfallExpenseId }] : []),
]

export function deleteWithLinksOps(kind, record, linked = {}) {
  if (!record?.id) return { ops: [], loose: [] }
  const id = record.id
  const ops = [{ op: 'delete', name: kind === 'income' ? 'income' : 'expenses', id }]
  const loose = []
  // Update a linked doc only if it still points at this record.
  const relink = (list, name, docId, pointsHere, data) => {
    if (!docId) return
    if (!list) return void loose.push({ op: 'update', name, id: docId, data })
    const doc = list.find((x) => x.id === docId)
    if (doc && pointsHere(doc)) ops.push({ op: 'update', name, id: docId, data })
  }

  // The group entry this mirrors (a purchase you paid, or a settle-up paid to you).
  if (record.groupEntryId) ops.push({ op: 'delete', name: 'groupExpenses', id: record.groupEntryId })

  if (kind !== 'income') {
    // A commute trip IS its expense: without it the trip stays claimable.
    if (record.commuteTripId) ops.push({ op: 'delete', name: 'commuteTrips', id: record.commuteTripId })
    // A commuter pass whose cost this expense booked: drop the link, so the
    // pass's cost is deducted from the account it was paid from again.
    relink(linked.passes, 'commutePasses', record.commutePassId, (p) => p.expenseId === id, { expenseId: null })
    // Orders stay (they hold return/points history) but drop the dead link.
    relink(linked.orders, 'onlineOrders', record.orderId, (o) => o.expenseId === id, { expenseId: null })
    return { ops, loose }
  }

  // A refund income → the order's refund is unpaid again.
  relink(linked.orders, 'onlineOrders', record.orderId, (o) => o.refundIncomeId === id, {
    refundIncomeId: null,
    refundStatus: 'pending',
  })

  // A reimbursement income → the claim is approved-but-unpaid again. Both
  // incomeId and receivedVia go, since claimStage() reads either as "paid".
  // Claims settled inside a salary point back at that salary instead.
  const reopened = new Set()
  if (record.claimId) {
    relink(linked.claims, 'commuteClaims', record.claimId, (c) => c.incomeId === id, RESET_CLAIM)
    const claim = linked.claims?.find((c) => c.id === record.claimId && c.incomeId === id)
    if (claim) {
      reopened.add(claim.id)
      ops.push(...claimBookingDeletes(claim))
    }
  }
  for (const c of linked.claims || []) {
    if (c.salaryIncomeId !== id || reopened.has(c.id)) continue
    ops.push({ op: 'update', name: 'commuteClaims', id: c.id, data: { ...RESET_CLAIM, salaryIncomeId: null } })
    ops.push(...claimBookingDeletes(c))
    reopened.add(c.id)
  }
  // Their lines go back to "on a report", as reopening a paid report does.
  for (const item of linked.officeItems || []) {
    if (reopened.has(item.claimId) && item.status === 'received') {
      ops.push({ op: 'update', name: 'officeReimbursements', id: item.id, data: { status: 'applied' } })
    }
  }

  // A windfall that booked this income: still a gain, but no longer pointing at
  // money that is gone — the All feed hides any windfall that has an incomeId.
  for (const w of linked.windfalls || []) {
    if (w.incomeId === id) ops.push({ op: 'update', name: 'windfalls', id: w.id, data: { incomeId: null } })
  }
  return { ops, loose }
}
