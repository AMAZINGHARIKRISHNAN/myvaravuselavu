// What the Tax tab stores, and how. Everything lives under users/{uid}/, where
// the security rules let only you in.
//
//   taxVault/main     the wrapped data key and its salt (no secret)
//   taxPeople         one per family member. Plain: relation, nickname,
//                     bank name, last 4 digits, document links, ticks.
//                     Sealed: date of birth, bank details.
//   taxPlans          planned transfers, kept apart from money really sent
//   taxFiles          one per document: sealed name and type, chunk count
//   taxFileChunks     the encrypted file in pieces under 1 MiB each
//   taxCertificates   one per year: the tax certificate figures, sealed
//   taxDeadlines      reminders
//
// Remittances stay in the existing `transfers` collection with optional
// fields only (see lib/tax/family.js). Old transfers get no route, so they do
// not count until reviewed.
import { ROUTES } from './family'
import { open, seal } from './vault'
import { lastFour } from './taxSession'

export const TAX_COLLECTIONS = ['taxVault', 'taxPeople', 'taxPlans', 'taxFiles', 'taxFileChunks', 'taxCertificates', 'taxDeadlines']

export const RELATIONS = ['father', 'mother', 'sister', 'brother', 'grandfather', 'grandmother', 'spouse', 'child', 'other']
export const EXCEPTIONS = ['none', 'student', 'disability']
export const DOC_KINDS = ['relationship', 'receipt', 'translation', 'exception', 'certificate', 'payslip']
const DOC_SLOTS = ['relationship', 'translation', 'exception']

const text = (v, max = 80) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null)

export const SEAL_LABELS = {
  birth: 'taxPeople.birth',
  bank: 'taxPeople.bank',
  certificate: 'taxCertificates.figures',
  fileMeta: 'taxFiles.meta',
  fileBody: 'taxFiles.body',
}

const BANK_FIELDS = ['holder', 'bank', 'branch', 'ifsc', 'number', 'type', 'notes']

// The record saved for a family member. Birth date and bank details are
// sealed with the vault key before they leave this function.
export async function personRecord(input, key) {
  const relation = RELATIONS.includes(input?.relation) ? input.relation : 'other'
  const bank = input?.bank && BANK_FIELDS.some((f) => text(input.bank[f])) ? Object.fromEntries(BANK_FIELDS.map((f) => [f, text(input.bank[f], 200)])) : null
  const birth = day(input?.birth)
  const docs = Object.fromEntries(
    DOC_SLOTS.map((slot) => [slot, input?.docs?.[slot] === 'not-needed' ? 'not-needed' : text(input?.docs?.[slot], 40) || null])
  )
  return {
    relation,
    nickname: text(input?.nickname, 40) || relation,
    livesAbroad: input?.livesAbroad !== false,
    livesWithMe: input?.livesWithMe === true,
    exception: EXCEPTIONS.includes(input?.exception) ? input.exception : 'none',
    // { 2026: true }: one tick per tax year, so a new year starts unticked.
    incomeUnderLimit: Object.fromEntries(
      Object.entries(input?.incomeUnderLimit && typeof input.incomeUnderLimit === 'object' ? input.incomeUnderLimit : {}).filter(([y, v]) => /^\d{4}$/.test(y) && v === true)
    ),
    docs,
    bankName: bank ? text(bank.bank, 60) : '',
    bankLast4: bank ? lastFour(bank.number) : '',
    birth: birth ? await seal(key, { birth }, SEAL_LABELS.birth) : null,
    bank: bank ? await seal(key, bank, SEAL_LABELS.bank) : null,
  }
}

// A saved record with its sealed parts opened, for an unlocked screen.
export async function openPerson(record, key) {
  return {
    ...record,
    birth: record?.birth ? (await open(key, record.birth, SEAL_LABELS.birth)).birth : null,
    bank: record?.bank ? await open(key, record.bank, SEAL_LABELS.bank) : null,
  }
}

const CERT_FIELDS = ['gross', 'salaryIncome', 'deductionsTotal', 'incomeTax', 'socialInsurance', 'dependents', 'basicDeduction']

export async function certificateRecord(year, figures, key) {
  const clean = Object.fromEntries(CERT_FIELDS.map((f) => [f, Number.isFinite(Number(figures?.[f])) ? Number(figures[f]) : null]))
  return { year: Number(year), figures: await seal(key, clean, SEAL_LABELS.certificate) }
}

export const openCertificate = async (record, key) => ({ year: record.year, ...(await open(key, record.figures, SEAL_LABELS.certificate)) })

// Optional tax fields for an existing transfer. Anything else is dropped, and
// a confirmation only stays on a route that needs one.
export function transferTaxFields(input) {
  const out = {}
  if (typeof input?.taxPersonId === 'string' && input.taxPersonId) out.taxPersonId = input.taxPersonId.slice(0, 40)
  if (ROUTES[input?.route]) out.route = input.route
  if (out.route && ROUTES[out.route].counts === 'confirmed' && day(input?.taxOfficeConfirmed?.on)) {
    out.taxOfficeConfirmed = { on: input.taxOfficeConfirmed.on, note: text(input.taxOfficeConfirmed.note, 300) }
  }
  if (typeof input?.feeOnReceipt === 'boolean') out.feeOnReceipt = input.feeOnReceipt
  if (input?.purpose === 'living' || input?.purpose === 'education') out.purpose = input.purpose
  for (const f of ['receiptFileId', 'translationFileId']) if (typeof input?.[f] === 'string' && input[f]) out[f] = input[f].slice(0, 40)
  if (day(input?.receivedOn)) out.receivedOn = input.receivedOn
  if (input?.receiptChecks && typeof input.receiptChecks === 'object') {
    out.receiptChecks = Object.fromEntries(['myName', 'receiverName', 'date', 'amount'].map((k) => [k, input.receiptChecks[k] === true]))
  }
  if (input?.taxIgnore === true) out.taxIgnore = true
  return out
}

export const TRANSFER_TAX_KEYS = ['taxPersonId', 'route', 'taxOfficeConfirmed', 'feeOnReceipt', 'purpose', 'receiptFileId', 'translationFileId', 'receivedOn', 'receiptChecks', 'taxIgnore']

// Every tax field for an update: kept values, and null for anything cleared,
// so unticking "Tax office confirmed" really removes it. Nothing else on the
// transfer is touched.
export function transferTaxUpdate(input) {
  const kept = transferTaxFields(input)
  return Object.fromEntries(TRANSFER_TAX_KEYS.map((k) => [k, kept[k] ?? null]))
}

// Numbers that must never be stored: My Number and Aadhaar (12 digits), PAN,
// and card numbers. Shown beside free-text notes; it warns, it does not block,
// because a 12-digit bank account number looks the same.
export function forbiddenNumberWarning(note) {
  const s = String(note || '').normalize('NFKC')
  if (/\b[A-Z]{5}\d{4}[A-Z]\b/.test(s)) return 'This looks like a PAN. Do not store PAN, Aadhaar, My Number, card numbers, passwords, PINs or OTPs here.'
  const runs = s.match(/\d[\d -]{10,22}\d/g) || []
  for (const run of runs) {
    const digits = run.replace(/\D/g, '')
    if (digits.length === 12) return 'This looks like an Aadhaar or My Number. Do not store those. If it is an account number, put it in the account number field.'
    if (digits.length >= 13 && digits.length <= 19 && luhn(digits)) return 'This looks like a card number. Do not store card numbers.'
  }
  if (/\b(otp|pin|password|パスワード|暗証番号)\b/i.test(s)) return 'Do not store passwords, PINs or OTPs.'
  return null
}

function luhn(digits) {
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i])
    if (i % 2 === 1) {
      d *= 2
      if (d > 9) d -= 9
    }
    sum += d
  }
  return sum % 10 === 0
}
