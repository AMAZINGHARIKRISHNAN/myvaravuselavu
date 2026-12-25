// Reading a payslip photograph, or a PDF the phone could not read itself.
//
// The ONLY place the model touches a payslip. It copies what is printed: every
// line with its Japanese label and amount, and the totals. The English, the
// checks and every sum are done here and in payslipParse.js, offline, so a
// reading is checked rather than trusted.
//
// Sensitivity note, stated plainly because it is not the same as a receipt:
// a payslip carries your employer, your employee number and often your address.
// The whole image is sent. On the free tier prompts may be used to improve
// Google's models. The image is never stored: only the figures are kept.
import { ask, MODEL_LITE } from './ai'
import { normalizePeriod } from './payslip'
import { checkParsedPayslip, toNumber } from './payslipParse'
import { englishFor, isTotalLabel, lineKey, TOTALS } from './payslipTerms'

const LINE = '{"ja":string,"en":string,"amount":number}'

export const PAYSLIP_PROMPT = [
  'You are reading a Japanese payslip: 給与明細 (monthly salary) or 賞与明細 (bonus).',
  'Return ONLY JSON, exactly this shape:',
  '{"kind":"salary"|"bonus","period":"YYYY-MM",',
  ` "payments":[${LINE}],"deductions":[${LINE}],"attendance":[${LINE}],`,
  ' "totals":{"gross":number|null,"deductions":number|null,"net":number|null},"confidence":0..1}',
  '',
  'Rules:',
  '- Copy EVERY line of the 支給 (payments) and 控除 (deductions) sections, one item each, in the order printed.',
  '  "ja" is the label exactly as printed, in Japanese. "en" is a short English meaning of it.',
  '- Skip lines that are blank or 0 in 支給 and 控除. Keep 勤怠 (days and hours) lines in "attendance", zeros included.',
  '- Never put a total in a list. Totals go in "totals":',
  '  gross = 総支給額 / 支給合計, deductions = 控除合計, net = 差引支給額 / 振込支給額. null if not printed.',
  '- Amounts are plain numbers: no ¥, no 円, no commas. A minus printed on the slip stays a minus.',
  '- "kind" is "bonus" for a 賞与 slip, otherwise "salary".',
  '- "period" is the pay month (支給年月, or the month of 支給日). 令和 N is 2018 + N: 令和8年 is 2026.',
  '- Report exactly what is printed. Do not calculate, correct or guess anything.',
  '- "confidence" is your honest reading of how legible the slip was.',
  '- If this is not a payslip, return {"confidence":0}.',
].join('\n')

const text = (v) => (typeof v === 'string' && v.trim() && v.trim().toLowerCase() !== 'null' ? v.trim() : null)
const amountOf = (v) =>
  typeof v === 'number' && Number.isFinite(v) ? v : toNumber(String(v ?? '').replace(/円|¥|￥/g, '').replace(/[−–△▲]/g, '-'))

// "2026-12", or an era date the model left as printed: 令和8年12月 is 2026-12.
const periodOf = (v) => {
  const era = String(v ?? '').normalize('NFKC').match(/(?:令和|R)\s*(\d{1,2})\s*[年./-]\s*(\d{1,2})/)
  if (era) return normalizePeriod(`${2018 + Number(era[1])}-${era[2]}`)
  return normalizePeriod(v)
}

// The model's reading → a slip in the shape the PDF reader produces.
//
// `known` is every label already on saved slips. When this employer has always
// printed 健康保険料 and the model writes 健康保険, the line is filed under the
// saved label, so the month-by-month table does not show one line stopping and
// another starting.
export function aiSlip(raw, known = []) {
  const confidence = Number.isFinite(Number(raw?.confidence)) ? Number(raw.confidence) : null
  const labels = new Map(known.filter(Boolean).map((ja) => [lineKey(ja), ja]))
  const totals = {}

  const lines = (list, { keepZero = false } = {}) =>
    (Array.isArray(list) ? list : [])
      .map((l) => ({ ja: text(l?.ja), en: text(l?.en), amount: amountOf(l?.amount) }))
      .filter((l) => l.ja && Number.isFinite(l.amount) && (keepZero || l.amount !== 0))
      .filter((l) => {
        // A total the model put in a list anyway: kept as the total, never as
        // a line, or every sum would count it twice.
        if (!isTotalLabel(l.ja)) return true
        const key = TOTALS[l.ja].key
        if (!Number.isFinite(totals[key])) totals[key] = l.amount
        return false
      })
      .map((l) => {
        const ja = labels.get(lineKey(l.ja)) || l.ja
        return { ja, en: englishFor(ja) || l.en || '', amount: l.amount }
      })

  const payments = lines(raw?.payments)
  const deductions = lines(raw?.deductions)
  const attendance = lines(raw?.attendance, { keepZero: true })
  for (const key of ['gross', 'deductions', 'net']) {
    const v = amountOf(raw?.totals?.[key])
    if (Number.isFinite(v)) totals[key] = v
  }

  const bonusLine = payments.some((l) => /賞与/.test(l.ja)) && !payments.some((l) => /基本給/.test(l.ja))
  const slip = {
    kind: raw?.kind === 'bonus' || bonusLine ? 'bonus' : 'salary',
    period: periodOf(raw?.period),
    payments,
    deductions,
    attendance,
    totals,
  }

  if (payments.length === 0 && !Number.isFinite(totals.net)) {
    return { ok: false, slip, problems: ['No payslip lines could be read.'], confidence }
  }
  return { ...checkParsedPayslip(slip), slip, confidence }
}

// Read it, then check it. The caller shows the problems and lets you fix the
// figures before anything is saved. The lite model: as exact on a printed
// table, and seconds instead of minutes.
export async function extractPayslip(dataUrl, { model = MODEL_LITE, known = [] } = {}) {
  const raw = await ask(PAYSLIP_PROMPT, {
    json: true,
    image: dataUrl,
    model,
    feature: 'payslips',
  })
  return aiSlip(raw, known)
}
