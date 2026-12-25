// A screenshot of a transaction history → the lines printed on it.
//
// The model only READS. It copies what is on the picture: text, the amount with
// the marks on it, the colour it is printed in, the balance next to it. It is
// never asked for a plus or minus: asked that, it works one out from the colour
// and the answer looks as certain as a printed one. Which way the
// money went, what kind of record it is and whether the app already has it are
// all decided on this phone, in statementPlan.js, where they can be tested.
import { ask, MODEL_LITE } from './ai'
import { parseDateInput, toDateInputValue } from './format'

// The apps a picture can come from. `days` is how far apart the app's own date
// and yours may be for the same event: a bank books a card payment days later,
// a train gate does not. Yen unless `country` says otherwise.
export const STATEMENT_APPS = {
  mufg: { label: 'MUFG', days: 4 },
  pasmo: { label: 'Pasmo', days: 0 },
  nimoca: { label: 'nimoca', days: 0 },
  paypay: { label: 'PayPay', days: 1 },
  inbank: { label: 'Indian bank', days: 3, country: 'IN' },
  upi: { label: 'UPI app', days: 1, country: 'IN' },
  other: { label: 'Other app', days: 2 },
}

export const countryOfApp = (app) => STATEMENT_APPS[app]?.country || 'JP'

const TYPES = [
  'purchase', 'ride', 'charge', 'cash', 'fee', 'salary', 'interest', 'refund', 'sent', 'received', 'transfer', 'points', 'other',
]

export const STATEMENT_PROMPT = [
  'This is a phone screenshot, or a PDF statement, of a transaction history from a bank or payment app, Japanese (MUFG bank,',
  'Mobile PASMO, nimoca, PayPay or similar) or Indian (a bank, or a UPI app). Copy out every transaction line,',
  'from every page of a PDF.',
  'Return JSON only, exactly this shape:',
  '{"app":"mufg"|"pasmo"|"nimoca"|"paypay"|"inbank"|"upi"|"other","currency":"JPY"|"INR","confidence":0..1,',
  '"balance":number|null,"points":number|null,"lines":[{"date":string|null,',
  '"time":"HH:MM"|null,"text":string,"shop":string|null,"amount":string,"mark":string|null,',
  '"color":"red"|"blue"|"green"|"black"|"white"|"grey"|null,"balance":number|null,"type":string,',
  '"status":string|null,"struck":true|false,"points":number|null,"from":string|null,"to":string|null}]}',
  '',
  'Rules:',
  '- Copy only what is printed. Never guess, add up, or fill in a missing figure.',
  '- "app": inbank = any Indian bank (SBI, HDFC, ICICI, Axis, Canara...). upi = Google Pay, PhonePe, Paytm, BHIM and similar.',
  '  A Japanese bank other than MUFG (ゆうちょ, みずほ, 楽天銀行...) is other, never inbank.',
  '  The app is the one whose screen this is, not a bank named in a line: a PayPay top-up (チャージ 三菱UFJ銀行) is paypay.',
  '- The first "balance": the balance of the whole account printed once, away from the lines',
  '  (残高, 現在残高, PayPay残高, Available balance). Null if there is none or it is hidden.',
  '- The first "points": the PayPay Points balance printed once (PayPayポイント, 保有ポイント), or null. Never yen.',
  '- A PayPay payment detail page (one payment, with its PayPay残高 and PayPayポイント parts) is one line.',
  '- Keep the lines in the same order as on the screen, top to bottom, and include every one.',
  '- "date": YYYY-MM-DD. If the year is not on the screen, MM-DD. A date heading applies to the lines under it.',
  '  Indian dates are day first: 05/12/2026 is 2026-12-05.',
  '  If it says 今日 or 昨日, return "today" or "yesterday". Null if there is no date.',
  '- "text": the description exactly as printed, without the date, time and amount.',
  '- "shop": the shop, company or person in the description, always in English letters: セブン-イレブン is 7-Eleven,',
  '  すき家 is Sukiya, ヤマダ タロウ is Yamada Taro. No branch name. Null if none is named (物販, カード, 手数料).',
  '  Of a bank line like UPI/DR/6234/SWIGGY/YESB/pay it is only the name: Swiggy.',
  '- "amount": the money that moved, copied exactly as printed with every mark on it: "7,480円", "-260", "+5,000円",',
  '  "160 yen", "₹350.50 Dr". Never add a plus or minus that is not printed there. Not the balance.',
  '- "status": the state printed on the line, copied: Payment Completed, Payment Canceled, Top-Up Completed,',
  '  Award in Process, 支払い完了, 取消済み. Null if none.',
  '- "struck": true only when the amount is printed crossed out (a line through it). Otherwise false.',
  '- "mark": another printed word, or the heading of the column the amount is in, that says which way the money went,',
  '  copied: 出金, 入金, Withdrawal, Deposit, Debited, Received. Null if none is printed. Never work it out from the colour.',
  '- "color": the colour the amount itself is printed in.',
  '- "balance" in a line: the balance (残高, Closing balance) printed for that line, or null.',
  `- "type": one of ${TYPES.join(', ')}.`,
  '  ride = train or bus. charge = adding money to a card or wallet (チャージ, Top-Up from a bank). cash = ATM or カード withdrawal or deposit.',
  '  A mobile or DTH recharge, a bill or a shop is a purchase. sent = paid to a person. received = from a person.',
  '  fee = 手数料 or a bank charge. salary = 給与 or 給料. interest = 利息. transfer = a bank transfer (振込) with no direction in words.',
  '  refund = money given back: 返金, 取消, キャンセル, 支払い受付の取消. A payment only accepted so far (支払い受付) is a purchase.',
  '  points = PayPay Points or other points, never yen: ポイント付与, ポイント獲得, 付与取消, ポイント運用.',
  '- "points" in a line: the part of a payment paid with PayPay Points (PayPayポイント, ポイント利用), only when it is',
  '  printed apart from the money. "amount" is still the whole payment. Null if not printed. Never points earned.',
  '- "from" and "to": the two stations or stops of a ride, in English letters. Otherwise null.',
  '- Leave out a line whose amount is cut off at the edge of the picture, or a row half hidden under the header at',
  '  the top: never guess an amount you cannot fully see. Leave out totals, adverts and menus.',
  '- If this is not a transaction history, return {"app":"other","confidence":0,"lines":[]}.',
].join('\n')

const MIN_CONFIDENCE = 0.4
const MAX_LINES = 150 // a month's statement PDF

const plain = (v) => String(v ?? '').normalize('NFKC')

const text = (v, max = 80) => {
  const s = plain(v).replace(/\s+/g, ' ').trim()
  return s && s.toLowerCase() !== 'null' ? s.slice(0, max) : ''
}

// "¥1,200", "１，２００円" and 1200 are all 1200, and "₹1,20,000.50 Cr" is
// 120000.5. Yen has no decimals, rupees have two. Anything else is null.
const unsign = (v) => plain(v).trim().replace(/^[−–△▲]/, '-') // the other ways a minus is printed
const money = (v, country) => {
  const round = (n) => (country === 'IN' ? Math.round(n * 100) / 100 : Math.round(n))
  if (typeof v === 'number') return Number.isFinite(v) ? round(v) : null
  const m = unsign(v)
    .replace(/[,\s¥円₹]|yen|jpy|rs\.?|inr|[cd]r\.?$/gi, '')
    .replace(/(pts?|p|ポイント)$/i, '') // a points line: "+15pt", "15P"
    .match(/^[+-]?\d+(\.\d+)?$/)
  return m ? round(Number(m[0])) : null
}

// The year is often missing. A day that has not come yet this year belongs to
// last year; nothing on a history is in the future.
export function resolveDate(value, today = new Date()) {
  const s = plain(value).trim().toLowerCase()
  if (!s) return null
  const day = (back) => toDateInputValue(new Date(today.getFullYear(), today.getMonth(), today.getDate() - back, 12))
  if (s === 'today') return day(0)
  if (s === 'yesterday') return day(1)

  const m = s.match(/^(?:(\d{4})[-/.年])?(\d{1,2})[-/.月](\d{1,2})日?$/)
  if (!m) return null
  const pad = (n) => String(n).padStart(2, '0')
  const at = (year) => {
    const key = `${year}-${pad(m[2])}-${pad(m[3])}`
    return parseDateInput(key) ? key : null
  }
  const now = day(0)
  if (m[1]) {
    const key = at(Number(m[1]))
    if (key && key <= now) return key
  }
  for (let back = 0; back <= 4; back++) {
    const key = at(today.getFullYear() - back)
    if (key && key <= now) return key
  }
  return null
}

const COLORS = { red: 'red', blue: 'blue', green: 'green', black: 'plain', white: 'plain', grey: 'plain', gray: 'plain' }

// Which way the money went, from what is printed on or beside the amount: a
// plus or minus, Cr or Dr, or a word. Null when nothing says.
const OUT = /^(-|dr\b|debit|withdraw|paid|出金|引出|引き出し|お?支払)/i
const IN = /^(\+|cr\b|credit|deposit|received|入金|預入|お預か?り)/i
function printedSign(amount, ...marks) {
  const printed = unsign(amount)
  const found = [printed, printed.match(/[cd]r\.?$/i)?.[0], ...marks.map(unsign)].filter(Boolean)
  const said = found.find((t) => OUT.test(t) || IN.test(t))
  return !said ? null : OUT.test(said) ? '-' : '+'
}

// The state of a payment that never went through. A refund (返金, Refund) is
// money coming back, and is a line of its own.
const CANCELLED = /cancel+ed|取消済|取り消し済|キャンセル済|支払い取消/i

function cleanLine(raw, { today, country }) {
  const amount = money(raw?.amount, country)
  if (!amount) return null // nothing moved, or it could not be read
  const time = plain(raw?.time).match(/^([01]?\d|2[0-3]):([0-5]\d)/)
  // PayPay Points that paid part of it: never more than the whole payment.
  const points = Math.abs(money(raw?.points, 'JP') || 0)
  return {
    date: resolveDate(raw?.date, today),
    time: time ? `${time[1].padStart(2, '0')}:${time[2]}` : null,
    text: text(raw?.text),
    shop: text(raw?.shop, 60),
    amount: Math.abs(amount),
    sign: printedSign(raw.amount, raw.mark, raw.sign),
    color: COLORS[plain(raw?.color).trim().toLowerCase()] || null,
    balance: money(raw?.balance, country),
    // Loading a wallet is a Japanese habit; an Indian "recharge" is a phone bill.
    type: TYPES.includes(raw?.type) && !(country === 'IN' && raw.type === 'charge') ? raw.type : 'other',
    from: text(raw?.from, 60),
    to: text(raw?.to, 60),
    // A payment cancelled before it went through: printed, but nothing moved.
    ...(raw?.struck === true || CANCELLED.test(plain(raw?.status)) ? { cancelled: true } : {}),
    ...(country === 'JP' && raw?.type !== 'points' && points > 0 && points <= Math.abs(amount) ? { points } : {}),
  }
}

// What the model returned → lines this app can use. Anything malformed is
// dropped here, so nothing after this has to doubt its input.
export function cleanReading(raw, { today = new Date() } = {}) {
  const named = Object.hasOwn(STATEMENT_APPS, raw?.app) ? raw.app : 'other'
  // Rupees can only be an Indian history, whatever it was called, and yen never.
  const currency = plain(raw?.currency).trim().toUpperCase()
  // Kana or kanji on it: a Japanese history, in yen, whatever it was called.
  const japanese = /[\u3040-\u30ff\u4e00-\u9fff]/.test(JSON.stringify(Array.isArray(raw?.lines) ? raw.lines.slice(0, 30) : []))
  const mixedUp =
    (currency === 'INR' && countryOfApp(named) !== 'IN' && !japanese) ||
    ((currency === 'JPY' || japanese) && countryOfApp(named) === 'IN')
  const app = !mixedUp ? named : currency === 'INR' && !japanese ? 'inbank' : 'other'
  const country = countryOfApp(app)
  const confidence = Number(raw?.confidence)
  const unsure = Number.isFinite(confidence) && confidence < MIN_CONFIDENCE
  const found = Array.isArray(raw?.lines) && !unsure ? raw.lines.slice(0, MAX_LINES) : []
  const lines = found.map((l) => cleanLine(l, { today, country })).filter(Boolean)
  // Why nothing came of it: lines were seen but no amount could be read, or no
  // list was seen at all.
  const why = lines.length > 0 ? undefined : found.length > 0 ? 'amounts' : 'none'
  const points = app === 'paypay' && !unsure ? money(raw?.points, 'JP') : null
  return {
    app,
    lines,
    balance: unsure ? null : money(raw?.balance, country),
    ...(points != null ? { points } : {}),
    ...(why ? { why } : {}),
  }
}

// Reads one picture. Throws when the call itself fails.
// `hint`: the account the pictures were uploaded for (Wallet → its history).
export async function readStatement(imageDataUrl, { today, hint = '' } = {}) {
  const said = hint ? `\n\nThe person uploaded this for their ${hint} account, so it is ${hint}'s history unless the screen plainly is another app's.` : ''
  const raw = await ask(STATEMENT_PROMPT + said, {
    json: true,
    image: imageDataUrl,
    // As exact as the bigger model on these, and in seconds instead of minutes.
    model: MODEL_LITE,
    feature: 'statements',
  })
  return cleanReading(raw, { today })
}
