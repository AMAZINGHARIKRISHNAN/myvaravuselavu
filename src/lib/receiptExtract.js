// A photographed receipt → a draft expense the normal entry flow can confirm.
//
// The model READS; it does not decide. What comes back is text off a piece of
// paper, and paper is not authoritative about this app's data model: it does
// not know which of your cards you used, and — critically — it does not decide
// the currency. A receipt printed in ₹ tells you where you were standing, not
// which account the money left.
//
// So everything extracted goes through the SAME gate a typed story does
// (validateRecord in storyIntake.js): unknown categories become 'Other', a
// payment method the app does not have is refused, missing figures become
// questions. Nothing here writes; the draft is handed to EntryFlow and a person
// taps save exactly as they would for a manual entry.
import { ask, MODEL_LITE } from './ai'
import { CATEGORIES } from './constants'
import { categoryForMerchant, storeKey } from './stores'
import { validateRecord } from './storyIntake'

export const RECEIPT_SCHEMA =
  '{"merchant":string,"total":number,"date":"YYYY-MM-DD","currency":"JPY"|"INR"|null,' +
  '"paidWith":string|null,"category":string|null,"lineItems":[{"name":string,"amount":number}],"confidence":0..1}'

export const RECEIPT_PROMPT = [
  'Read this receipt photograph and report what is printed on it.',
  'Return JSON only, exactly this shape:',
  RECEIPT_SCHEMA,
  '',
  'Rules:',
  '- Report only what you can actually read. Never guess a total from the line items.',
  '- "total" is the amount finally paid, after any discount and including tax (合計, Total, Grand Total).',
  '  Never the cash handed over (お預り, Cash tendered), the change (お釣り), a subtotal (小計) or a tax line.',
  '- Amounts are plain numbers: no symbols, no thousands separators.',
  '- "date" is the transaction date printed on the receipt, YYYY-MM-DD. Null if absent.',
  '  A Japanese era year: 令和8年 or R8 is 2026 (令和 N is 2018 + N). Indian dates are day first.',
  '- "currency" is what the receipt is printed in, or null if unclear.',
  '- "merchant" is the shop name, in English letters (セブン-イレブン is 7-Eleven), no branch.',
  '- "lineItems" names are short plain English, never Japanese: おにぎり 鮭 is Rice ball (salmon), 値引 is Discount.',
  '- "paidWith" is how it was paid, copied as printed: 現金, PayPay, VISA, 交通系IC, UPI, Card. Null if not printed.',
  `- "category" is the best fit for what was bought, one of: ${CATEGORIES.join(', ')}.`,
  '  Groceries and meals are Food; sweets, drinks and coffee alone are Snacks; medicine is Health.',
  '- "confidence" is your own honest reading of how legible this photo was.',
  '- If the image is not a receipt, or is unreadable, return {"confidence":0}.',
].join('\n')


// Below this, the reading is not worth putting in front of someone as a draft —
// a wrong total that looks confident is worse than typing it yourself.
export const MIN_CONFIDENCE = 0.4

const num = (v) => {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  const n = parseFloat(String(v ?? '').replace(/[^\d.-]/g, ''))
  return Number.isFinite(n) ? n : null
}

const text = (v) => (typeof v === 'string' && v.trim() && v.trim().toLowerCase() !== 'null' ? v.trim() : null)

// What is printed → one of YOUR payment methods. Only names that can mean one
// thing: "VISA" or "交通系IC" could be any of several cards, so those are left
// to how you usually pay at this shop.
const PRINTED = [
  [/paypay|ペイペイ/i, (m) => m.find((x) => /paypay/i.test(x))],
  [/pasmo|パスモ/i, (m) => m.find((x) => x === 'Pasmo')],
  [/nimoca|ニモカ/i, (m) => m.find((x) => x === 'nimoca')],
  [/edenred|エデンレッド/i, (m) => m.find((x) => x === 'Edenred')],
  [/現金|^cash/i, (m) => m.find((x) => x === 'Cash')],
  [/\bupi\b|gpay|google pay|phonepe|paytm|bhim/i, (m) => m.find((x) => x === 'UPI')],
]

// The card to offer first: the one printed on the receipt, else the one you
// used last time at this shop (`stores`, from storeProfiles). Only offered: the
// card is still tapped by hand, because it decides the currency.
export function suggestMethod(paidWith, merchant, vocab = {}) {
  const methods = vocab.paymentMethods || []
  const printed = text(paidWith)?.normalize('NFKC')
  const fromPaper = printed && PRINTED.find(([re]) => re.test(printed))?.[1](methods)
  if (fromPaper) return fromPaper
  const usual = (vocab.stores || []).find((s) => merchant && storeKey(s.name) === storeKey(merchant))?.paymentMethod
  return methods.includes(usual) ? usual : null
}

// The category to file it under: what you chose at this shop before, then the
// known chains, then the reader's guess from the items. Never invented: a word
// outside your list is dropped and the gate below makes it 'Other'.
export function suggestCategory(guess, merchant, vocab = {}) {
  const mine = (vocab.stores || []).find((s) => merchant && storeKey(s.name) === storeKey(merchant))?.category
  const allowed = vocab.categories || CATEGORIES
  return [mine, categoryForMerchant(merchant), text(guess)].find((c) => c && allowed.includes(c)) || null
}

// What the model read → a draft this app will accept.
//
// The printed currency is READ but never applied. It is kept only as a hint the
// UI can mention, because the currency of a record follows the payment method
// (see money.js) and the method is not on the receipt. An Indian receipt paid
// with a Japanese card is a yen expense, and a receipt cannot know that.
export function receiptToDraft(raw, vocab, { today = new Date() } = {}) {
  const confidence = num(raw?.confidence)
  const total = num(raw?.total)

  // Unreadable, or not a receipt at all.
  if (!total || total <= 0) return { ok: false, reason: 'no-total', confidence }
  if (confidence !== null && confidence < MIN_CONFIDENCE) {
    return { ok: false, reason: 'low-confidence', confidence }
  }

  const merchant = text(raw?.merchant)
  const printedCurrency = raw?.currency === 'INR' ? 'IN' : raw?.currency === 'JPY' ? 'JP' : null

  // Straight through the gate a typed story uses. paymentMethod is deliberately
  // absent: it is not on the receipt, and it is what decides the currency.
  const { record, missing } = validateRecord(
    {
      kind: 'expense',
      amount: total,
      category: suggestCategory(raw?.category, merchant, vocab),
      store: merchant,
      date: text(raw?.date) || undefined,
      note: '',
    },
    vocab
  )

  return {
    ok: true,
    confidence,
    // Never applied to the record — surfaced so a screen can say "the receipt
    // says ₹" while the app waits for the method to decide.
    printedCurrency,
    suggestedMethod: suggestMethod(raw?.paidWith, merchant, vocab),
    lineItems: Array.isArray(raw?.lineItems)
      ? raw.lineItems
          .map((l) => ({ name: text(l?.name), amount: num(l?.amount) }))
          .filter((l) => l.name && l.amount)
          .slice(0, 30)
      : [],
    record: { ...record, date: record.date ?? today },
    missing,
  }
}

// Read a receipt. Throws on transport failure so the caller can fall back to
// manual entry — this never returns a half-draft.
// The lite model: as exact on a receipt, and seconds instead of minutes.
export async function extractReceipt(imageDataUrl, vocab, { model = MODEL_LITE, today } = {}) {
  const raw = await ask(RECEIPT_PROMPT, {
    json: true,
    image: imageDataUrl,
    model,
    feature: 'receipts',
  })
  return receiptToDraft(raw, vocab, { today })
}
