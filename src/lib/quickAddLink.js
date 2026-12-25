import { CATEGORIES, NON_ACCOUNT_PAYMENT_METHODS } from './constants'

// Reading a quick-add link: /quick-add?amount=500&note=lunch&category=Food&payment=Cash
//
// The link only ever PREFILLS the entry form. Nothing here saves, so reloading
// the page, a browser prefetching the link, or a Shortcut running twice can
// never create an entry by itself. Saving needs a tap on Save.
//
// Values arrive from outside the app (a Shortcut, a typed URL), so each one is
// checked. A bad amount is refused outright: guessing at money is worse than
// asking. A category or payment method the app does not know is dropped, and
// the form asks for it instead.

export const QUICK_ADD_PATH = '/quick-add'

const MAX_AMOUNT = 100_000_000
const MAX_NOTE = 200

// Case and spacing do not matter: "food", " Food " and "FOOD" all mean Food.
const matchName = (value, names) => {
  const wanted = String(value).trim().toLowerCase()
  return names.find((n) => n.toLowerCase() === wanted) || null
}

// Accepts "500", "1,200", "1200.50", "¥500" and "₹500". The currency sign is
// only tolerated, never read: the payment method decides the currency.
function parseAmount(raw) {
  const cleaned = String(raw).trim().replace(/^[¥₹]/, '').replace(/,/g, '')
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null
  const value = Number(cleaned)
  return value > 0 && value <= MAX_AMOUNT ? value : null
}

// Returns:
//   draft     what to prefill, or null when the link must not open a form
//   problems  plain-language notes about values that were ignored
//   error     why the link was refused, or null
export function parseQuickAdd(search, { accounts = [] } = {}) {
  const params = new URLSearchParams(search)
  const problems = []
  const draft = {}

  const rawAmount = params.get('amount')
  if (rawAmount !== null && rawAmount.trim() !== '') {
    const amount = parseAmount(rawAmount)
    if (amount === null) {
      return {
        draft: null,
        problems,
        error: `The link's amount "${rawAmount.slice(0, 40)}" is not a positive number, so nothing was filled in.`,
      }
    }
    draft.amount = amount
  }

  const note = params.get('note')
  if (note && note.trim()) draft.note = note.trim().slice(0, MAX_NOTE)

  const rawCategory = params.get('category')
  if (rawCategory && rawCategory.trim()) {
    const category = matchName(rawCategory, CATEGORIES)
    if (category) draft.category = category
    else problems.push(`"${rawCategory.slice(0, 40)}" is not one of your categories, so pick one below.`)
  }

  // "payment" is the documented name; "method" is accepted as well.
  const rawPayment = params.get('payment') ?? params.get('method')
  if (rawPayment && rawPayment.trim()) {
    const methods = [...accounts.map((a) => a.label), ...NON_ACCOUNT_PAYMENT_METHODS]
    const paymentMethod = matchName(rawPayment, methods)
    if (paymentMethod) draft.paymentMethod = paymentMethod
    else problems.push(`"${rawPayment.slice(0, 40)}" is not one of your payment methods, so pick one below.`)
  }

  return { draft, problems, error: null }
}

// Where to go after logging in. Only a quick-add link is carried through
// login, and only as a path inside this app, never an outside address.
export function returnAfterLogin(from) {
  if (typeof from !== 'string') return '/'
  return from === QUICK_ADD_PATH || from.startsWith(`${QUICK_ADD_PATH}?`) ? from : '/'
}
