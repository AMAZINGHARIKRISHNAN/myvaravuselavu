// Japanese payslip vocabulary, with English.
//
// A 給与明細書 is printed entirely in kanji, and if you cannot read kanji it is
// an unreadable wall with your own money in it. Every line this app stores
// keeps the original term AND an English gloss, so the slip can be read in
// either direction — and a term nobody has translated yet still shows up with
// its figure rather than being silently dropped.
//
// Terms are matched longest-first, so 現物非課税(控除) wins over 現物非課税.

// ---- Payments (支給) --------------------------------------------------------
const PAYMENTS = {
  '基本給(月給者)': 'Base pay (monthly)',
  基本給: 'Base pay',
  基本給与: 'Base pay',
  役職手当: 'Position allowance',
  職務手当: 'Duty allowance',
  資格手当: 'Qualification allowance',
  住宅手当: 'Housing allowance',
  家族手当: 'Family allowance',
  扶養手当: 'Dependant allowance',
  通勤手当: 'Commuting allowance',
  通勤費: 'Commuting cost',
  食事補助費: 'Meal subsidy',
  支度金: 'Settling-in allowance',
  '現物非課税': 'In-kind benefit (non-taxable)',
  互助会拠出金補助費: 'Mutual-aid contribution subsidy',
  時間外手当: 'Overtime allowance',
  普通残業手当: 'Overtime pay',
  深夜残業手当: 'Late-night overtime pay',
  休日出勤手当: 'Holiday work pay',
  皆勤手当: 'Perfect-attendance allowance',
  賞与: 'Bonus',
  夏季賞与: 'Summer bonus',
  冬季賞与: 'Winter bonus',
  決算賞与: 'Year-end company bonus',
  期末手当: 'Term-end allowance',
  業績手当: 'Performance allowance',
  特別手当: 'Special allowance',
  調整給: 'Adjustment pay',
  時間外勤務手当: 'Overtime pay',
  残業手当: 'Overtime pay',
  深夜手当: 'Late-night pay',
  休日手当: 'Holiday pay',
  在宅勤務手当: 'Work-from-home allowance',
  単身赴任手当: 'Living-apart allowance',
  欠勤控除: 'Absence deduction',
  遅刻早退控除: 'Late / early-leave deduction',
  通勤手当計: 'Commuting allowance',
  通勤交通費: 'Commuting cost',
  定期代: 'Commuter pass',
}

// ---- Deductions (控除) ------------------------------------------------------
const DEDUCTIONS = {
  健康保険料: 'Health insurance',
  健康保険: 'Health insurance',
  介護保険料: 'Long-term care insurance',
  介護保険: 'Long-term care insurance',
  '子ども・子育て支援金': 'Child support levy',
  子育て支援金: 'Child support levy',
  社会保険料: 'Social insurance',
  復興特別所得税: 'Reconstruction income tax',
  厚生年金保険料: 'Pension (employees)',
  厚生年金: 'Pension',
  雇用保険料: 'Employment insurance',
  雇用保険: 'Employment insurance',
  所得税: 'Income tax',
  住民税: 'Resident tax',
  社宅使用料: 'Company housing rent',
  寮費: 'Dormitory fee',
  '現物非課税(控除)': 'In-kind benefit (deducted back)',
  互助会拠出金: 'Mutual-aid contribution',
  財形貯蓄: 'Employee savings plan',
  組合費: 'Union dues',
  親睦会費: 'Social club fee',
  前払金: 'Advance repayment',
  年末調整: 'Year-end tax adjustment',
  年調過不足税額: 'Year-end tax adjustment',
  年末調整還付: 'Year-end tax refund',
  食券: 'Meal tickets',
  食事代: 'Meals',
  生命保険料: 'Life insurance',
  持株会: 'Employee share plan',
  貸付金返済: 'Loan repayment',
}

// ---- Attendance (その他 / 時間･日数) ---------------------------------------
const ATTENDANCE = {
  所定労働日数: 'Scheduled working days',
  出勤日数: 'Days attended',
  有休取得日数: 'Paid leave taken',
  有休残日数: 'Paid leave remaining',
  欠勤日数: 'Days absent',
  休日出勤日数: 'Holiday days worked',
  慶弔休暇: 'Compassionate leave',
  他特別休暇: 'Other special leave',
  生理休暇: 'Menstrual leave',
  夏季休暇: 'Summer leave',
  冬季休暇: 'Winter leave',
  出勤時間: 'Hours worked',
  労働日数: 'Working days',
  残業時間: 'Overtime hours',
  有給休暇: 'Paid leave',
  普通残業: 'Ordinary overtime',
  深夜残業: 'Late-night overtime',
  法定内残業時間: 'Statutory-range overtime',
  法定休日出勤: 'Statutory holiday work',
  法定休日深夜: 'Statutory holiday, late night',
  週残業時間: 'Weekly overtime',
  '60時間超残業': 'Overtime beyond 60 hours',
  '遅刻・早退時間': 'Late arrival / early leave',
}

// ---- Totals -----------------------------------------------------------------
// Named separately because they are not line items: they are the slip's own
// arithmetic, and storing them as lines would double every total.
export const TOTALS = {
  総支給額: { en: 'Gross pay', key: 'gross' },
  課税支給額: { en: 'Taxable pay', key: 'taxable' },
  非課税支給額: { en: 'Non-taxable pay', key: 'nonTaxable' },
  控除合計: { en: 'Total deductions', key: 'deductions' },
  社会保険料合計: { en: 'Social insurance total', key: 'socialInsurance' },
  差引支給額: { en: 'Net pay', key: 'net' },
  現金支給額: { en: 'Paid in cash', key: 'cash' },
  // The same totals as other payroll systems word them.
  支給合計: { en: 'Gross pay', key: 'gross' },
  支給合計額: { en: 'Gross pay', key: 'gross' },
  総支給金額: { en: 'Gross pay', key: 'gross' },
  控除額合計: { en: 'Total deductions', key: 'deductions' },
  控除合計額: { en: 'Total deductions', key: 'deductions' },
  差引支給合計: { en: 'Net pay', key: 'net' },
  差引支給金額: { en: 'Net pay', key: 'net' },
  振込支給額: { en: 'Paid into the bank', key: 'bank' },
  振込額: { en: 'Paid into the bank', key: 'bank' },
  銀行振込額: { en: 'Paid into the bank', key: 'bank' },
}

export const isTotalLabel = (ja) => Object.hasOwn(TOTALS, ja)

// One name for a line across months. 健康保険 one month and 健康保険料 the
// next, or a full-width space in one of them, is still the same deduction, and
// treating them as two would show one line stopping and another starting.
export function lineKey(ja) {
  return String(ja || '')
    .normalize('NFKC')
    .replace(/\s+/g, '')
    .replace(/料$/, '')
}

// Where a deduction goes. Tax and social insurance are what the government
// takes; everything else (rent for company housing, a union, a savings plan)
// is a deduction you chose or a cost of the job, and is not counted as tax.
const TAX = /所得税|住民税|市民税|県民税|都民税|年末調整|年調/
const SOCIAL = /健康保険|介護保険|厚生年金|年金保険|雇用保険|社会保険|子育て支援/

// The same, for a line typed in English.
const TAX_EN = /\b(income|resident|local|reconstruction)\s+tax\b|year-end tax/i
const SOCIAL_EN = /health insurance|care insurance|pension|employment insurance|social insurance|child support levy/i

export function lineGroup(ja, en = '') {
  const name = String(ja || '').normalize('NFKC')
  if (TAX.test(name) || TAX_EN.test(name) || TAX_EN.test(en)) return 'tax'
  if (SOCIAL.test(name) || SOCIAL_EN.test(name) || SOCIAL_EN.test(en)) return 'social'
  return 'other'
}

// The Japanese term for an English name typed by hand, so "Income tax" typed
// one month and 所得税 read off a PDF the next are the same line.
let back = null

export function jaFor(en) {
  back ??= new Map(Object.entries(ALL).reverse().map(([ja, name]) => [name.toLowerCase(), ja]))
  return back.get(String(en || '').trim().toLowerCase()) || ''
}

const ALL = { ...PAYMENTS, ...DEDUCTIONS, ...ATTENDANCE }

// English for a Japanese term, or '' when it is not one we know. An unknown
// term is never a reason to drop the line — the figure is the point, and the
// original label is always kept alongside.
export function englishFor(ja) {
  const term = String(ja || '').trim()
  if (!term) return ''
  if (ALL[term]) return ALL[term]
  if (TOTALS[term]) return TOTALS[term].en
  // A note in brackets after a known term: 通勤手当計(非課税) is the commuting
  // allowance, tax-free.
  const noted = term.normalize('NFKC').match(/^(.+?)\((非課税|課税|控除)\)$/)
  if (noted && englishFor(noted[1])) {
    return `${englishFor(noted[1])} (${{ 非課税: 'tax-free', 課税: 'taxed', 控除: 'deducted' }[noted[2]]})`
  }
  // Numbered variants the payroll system generates: その他控除1, 手当2…
  const stripped = term.replace(/[0-9０-９]+$/, '')
  const n = term.slice(stripped.length)
  if (stripped && ALL[stripped]) return `${ALL[stripped]}${n ? ` ${n}` : ''}`
  if (stripped === 'その他控除') return `Other deduction${n ? ` ${n}` : ''}`
  if (stripped === 'その他支給') return `Other payment${n ? ` ${n}` : ''}`
  if (stripped === 'その他') return 'Other'
  return ''
}

// A line's name, in English only. The Japanese is kept behind it to match the
// same line across months; it is shown only when no English is known at all.
export const lineName = (l) => l?.en || englishFor(l?.ja) || l?.ja || ''
