// A utility bill (electricity, gas, water, internet) → the figures printed on it.
//
// Same rule as receipts and payslips: the model READS, it does not decide.
// It copies the amount, the dates and the usage off the paper; everything that
// is worked out from them (cost per day, the change since last time, the
// weather's part in it) is worked out here, on the device, in houseCosts.js.
//
// A bill carries a name, an address and a customer number. The prompt says not
// to copy them, and the draft below keeps only the fields it names, so even a
// model that ignores the rule cannot get them into the database.
import { ask, MODEL_LITE } from './ai'

export const UTILITY_KINDS = ['electricity', 'gas', 'water', 'internet']
export const KIND_LABEL = {
  rent: 'Rent',
  electricity: 'Electricity',
  gas: 'Gas',
  water: 'Water',
  internet: 'Internet',
}
// What a kind is measured in. Internet is a flat fee: no usage to read.
export const KIND_UNIT = { electricity: 'kWh', gas: 'm³', water: 'm³', internet: '' }

export const BILL_SCHEMA =
  '{"kind":"electricity"|"gas"|"water"|"internet"|null,"company":string|null,"amount":number|null,' +
  '"from":"YYYY-MM-DD"|null,"to":"YYYY-MM-DD"|null,"days":number|null,"usage":number|null,' +
  '"unit":"kWh"|"m3"|null,"lastYearUsage":number|null,"dueDate":"YYYY-MM-DD"|null,' +
  '"billMonth":"YYYY-MM"|null,"confidence":0..1}'

export const BILL_PROMPT = [
  'Read this utility bill or usage notice (electricity, gas, water or internet; often Japanese) and report what is printed on it.',
  'Return JSON only, exactly this shape:',
  BILL_SCHEMA,
  '',
  'Rules:',
  '- "kind": electricity for 電気 (kWh), gas for ガス (m³), water for 水道 or 上下水道, internet for 光回線, インターネット or Wi-Fi.',
  '- "company" is the supplier in English letters: 九州電力 is Kyushu Electric, 東京電力 is TEPCO, 西部ガス is Saibu Gas, 東京ガス is Tokyo Gas. City water is "<City> Water".',
  '- "amount" is the amount billed this time, tax included (ご請求金額, 請求予定金額, 今回ご請求額, 料金合計). Never a past month, points, or a tax line.',
  '- Amounts and usage are plain numbers: no symbols, no thousands separators.',
  '- "from" and "to" are the first and last day of the usage period (ご使用期間, 使用期間). If only meter-reading dates (検針日) are shown, "from" is the previous reading date and "to" this reading date.',
  '- "days" is the number of days printed (ご使用日数, 日数), else null.',
  '- "usage" is the amount used this time (ご使用量, 使用量); "unit" is kWh or m3.',
  '- "lastYearUsage" is the usage printed for the same month last year (前年同月), else null.',
  '- "dueDate" is the payment or debit date (お支払期限, 口座振替日, 振替予定日), else null.',
  '- "billMonth" is the month the bill is for: 12月分 is that month of the bill\'s year.',
  '- A Japanese era year: 令和8年 or R8 is 2026 (令和 N is 2018 + N). A date printed without a year is in the bill\'s year.',
  '- Report only what you can read. Do not calculate, correct or guess anything. Unknown is null.',
  '- Never copy a name, an address, a customer number or a meter number.',
  '- If the image is not a utility bill, or cannot be read, return {"confidence":0}.',
].join('\n')

// Below this the reading is not put in front of anyone as a draft.
export const MIN_CONFIDENCE = 0.4

const num = (v) => {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  const n = parseFloat(String(v ?? '').replace(/[^\d.-]/g, ''))
  return Number.isFinite(n) ? n : null
}

const text = (v) => (typeof v === 'string' && v.trim() && v.trim().toLowerCase() !== 'null' ? v.trim() : null)

// 'YYYY-MM-DD' only when it is a real day: 2026-02-31 is refused, not rolled.
export function isoDay(v) {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(v ?? '').trim())
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const date = new Date(Date.UTC(y, mo - 1, d))
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

// Whole days from one ISO day to another (to − from), immune to clock changes.
export function daysBetween(from, to) {
  const a = isoDay(from)
  const b = isoDay(to)
  if (!a || !b) return null
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000)
}

export function addDays(day, n) {
  const d = isoDay(day)
  if (!d) return null
  return new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
}

const monthOf = (day) => (isoDay(day) ? isoDay(day).slice(0, 7) : null)

const kindOf = (v) => {
  const k = String(v ?? '').trim().toLowerCase()
  if (UTILITY_KINDS.includes(k)) return k
  if (/電気|electric|power/.test(k)) return 'electricity'
  if (/ガス|gas/.test(k)) return 'gas'
  if (/水道|water/.test(k)) return 'water'
  if (/internet|wi-?fi|光|broadband|fiber|fibre/.test(k)) return 'internet'
  return null
}

const unitOf = (v, kind) => {
  const u = String(v ?? '').trim().toLowerCase()
  if (u === 'kwh') return 'kWh'
  if (u === 'm3' || u === 'm³' || u === '㎥') return 'm³'
  return KIND_UNIT[kind] || ''
}

// What the model said → a bill the review sheet can show.
//
// Only the named fields survive. Dates that are not real days are dropped, a
// period that runs backwards loses both ends, and a period longer than about
// two months (water is billed every two) is not believed.
export function normaliseBill(raw) {
  const confidence = num(raw?.confidence) ?? 0
  const kind = kindOf(raw?.kind)
  const amount = num(raw?.amount)
  let from = isoDay(raw?.from)
  let to = isoDay(raw?.to)
  if (from && to && daysBetween(from, to) < 0) [from, to] = [null, null]
  const span = from && to ? daysBetween(from, to) : null
  if (span != null && span > 70) [from, to] = [null, null]
  const printedDays = num(raw?.days)
  // Inclusive count when only the two ends are known: 10 Nov → 9 Dec is 30 days.
  const days =
    printedDays && printedDays > 0 && printedDays <= 70
      ? Math.round(printedDays)
      : from && to
        ? daysBetween(from, to) + 1
        : null
  const usage = num(raw?.usage)
  const lastYearUsage = num(raw?.lastYearUsage)
  const billMonth = /^\d{4}-\d{2}$/.test(String(raw?.billMonth ?? '')) ? raw.billMonth : null
  const dueDate = isoDay(raw?.dueDate)
  const bill = {
    kind,
    company: text(raw?.company) || '',
    amount: amount != null && amount > 0 ? Math.round(amount) : null,
    from,
    to,
    days,
    usage: kind !== 'internet' && usage != null && usage >= 0 ? usage : null,
    unit: kind === 'internet' ? '' : unitOf(raw?.unit, kind),
    lastYearUsage: kind !== 'internet' && lastYearUsage != null && lastYearUsage >= 0 ? lastYearUsage : null,
    dueDate,
    period: billMonth || monthOf(to) || monthOf(dueDate),
  }
  const problems = []
  if (!kind) problems.push('Could not tell what kind of bill this is. Pick one.')
  if (!bill.amount) problems.push('No amount could be read. Type it in.')
  if (!from || !to) problems.push('No usage period could be read. Add the dates for the best stats.')
  const ok = confidence >= MIN_CONFIDENCE && Boolean(bill.amount)
  return { ok, problems, bill, confidence }
}

export async function extractBill(dataUrl, { model = MODEL_LITE } = {}) {
  const raw = await ask(BILL_PROMPT, { json: true, image: dataUrl, model, feature: 'bills' })
  return normaliseBill(raw)
}
