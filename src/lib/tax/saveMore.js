// Legal ways to pay less tax, worked out for one person's pay.
//
// Every number comes from lib/tax/rules/<year>.js and every saving from the
// engine: the tax without the method minus the tax with it. Nothing here
// knows a rate or an amount. All results are estimates.
import { estimate, incomeTax, residentTax } from './engine'

const yen = (n) => `¥${Math.round(Number(n) || 0).toLocaleString('en-US')}`
const pct = (r) => `${Number((r * 100).toFixed(3))}%`
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const monthDay = ({ month, day }) => `${MONTHS[month - 1]} ${day}`
const yearMonth = (ym) => {
  const [y, m] = String(ym).split('-').map(Number)
  return `${MONTHS[m - 1]} ${y}`
}

const kindsOf = (dependents = []) => dependents.map((d) => (typeof d === 'string' ? d : d?.kind)).filter(Boolean)

// Both taxes, with extra deductions that can differ between the two taxes
// (life insurance has a lower cap for resident tax).
function taxes(input, rules, extraIncomeTax = 0, extraResidentTax = extraIncomeTax) {
  const other = Math.max(0, Number(input.otherDeductions) || 0)
  const it = incomeTax({ ...input, otherDeductions: other + extraIncomeTax }, rules)
  const rt = residentTax({ ...input, otherDeductions: other + extraResidentTax }, rules)
  return { it, rt, total: it.tax + rt.tax }
}

// ---------------------------------------------------------------- dates

const DAY = 86_400_000
const parseDay = (s) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''))
  if (!m) return null
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))
  return d.getUTCMonth() === +m[2] - 1 ? d : null
}
const dayText = (d) => d.toISOString().slice(0, 10)
// February 29 plus a year lands on March 1.
const addYears = (d, n) => new Date(Date.UTC(d.getUTCFullYear() + n, d.getUTCMonth(), d.getUTCDate()))

// How long since arriving in Japan, against the non-permanent-resident rule.
// Assumes you lived in Japan the whole time since the arrival date: earlier
// stays in the last 10 years add to the total, long gaps abroad do not count.
// Dates are YYYY-MM-DD. Returns null without a usable arrival date.
export function fiveYearCounter(arrivalDate, today, rules) {
  const start = parseDay(arrivalDate)
  const now = parseDay(today)
  const rule = rules?.saving?.nonPermanentResident?.value
  if (!start || !now || !rule || start > now) return null
  const end = addYears(start, rule.years)
  const daysInJapan = Math.round((now - start) / DAY)
  let months = (now.getUTCFullYear() - start.getUTCFullYear()) * 12 + now.getUTCMonth() - start.getUTCMonth()
  if (now.getUTCDate() < start.getUTCDate()) months -= 1
  const y = Math.floor(months / 12)
  const m = months % 12
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
  return {
    daysInJapan,
    yearsText: `${plural(y, 'year')} ${plural(m, 'month')}`,
    underFive: now <= end,
    endsOn: dayText(end),
    daysLeft: Math.max(0, Math.round((end - now) / DAY)),
    limitYears: rule.years,
    withinYears: rule.within,
  }
}

// ---------------------------------------------------------------- hometown

// The donation that costs only the self-pay amount: the city's guide formula
//   income part x cap% / (100% - basic% - income tax rate x (1 + surtax)) + self-pay
// The income tax rate is the band for resident-tax taxable income minus the
// personal deduction differences. A guide only: the real limit is fixed when
// the year's income is final.
export function hometownLimit(input, rules) {
  const { capRate, basicRate, roundTo } = rules.saving.hometownLimit.value
  const selfPay = rules.saving.hometownSelfPay.value
  const rt = residentTax(input, rules)
  if (!rt.incomePart) return { limit: 0, incomePart: 0, rate: 0, selfPay }
  const differences = rules.residentTax.adjustment.value.differences
  const gap = differences.basic + kindsOf(input.dependents).reduce((sum, k) => sum + (differences[k] || 0), 0)
  const base = Math.max(0, rt.taxable - gap)
  const rate = rules.incomeTax.brackets.value.find((b) => base <= b.upTo).rate
  const surtax = rules.incomeTax.surtax.value
  const raw = (rt.incomePart * capRate) / (1 - basicRate - rate * (1 + surtax)) + selfPay
  return { limit: Math.floor(raw / roundTo + 1e-9) * roundTo, incomePart: rt.incomePart, rate, selfPay }
}

// ---------------------------------------------------------------- never do

export const NEVER_DO = [
  'Claiming a family member without sending them the required money.',
  'Sending money and getting it back.',
  'Sending cash with no receipt.',
  'Using one transfer for two people.',
  'Hiding income, in Japan or abroad.',
]

export const NEVER_DO_CONSEQUENCE =
  'A wrong claim can mean paying the tax back, with penalties and interest. Tax records can also be checked when you apply for permanent residency.'

// ---------------------------------------------------------------- cards

const CONFIRM = 'Confirm with the tax office'

// Cards for the Save more tab, biggest yearly saving first. `saving` and
// `cash` are yen per year, or null when they depend on figures the app does
// not have. `unverified` means a rule behind the figure was not read on an
// official page: show "Confirm with the tax office".
export function saveMoreCards({ year, rules, input = {}, arrivalDate = '', today = '' }) {
  if (!rules?.saving) return []
  const s = rules.saving
  const v = (name) => s[name].value
  const pay = { gross: Number(input.gross) || 0, socialInsurance: Number(input.socialInsurance) || 0, dependents: input.dependents || [], otherDeductions: input.otherDeductions || 0 }
  const hasPay = pay.gross > 0
  const base = hasPay ? taxes(pay, rules) : null
  const checked = estimate(pay, year)
  const engineUnverified = checked.ok ? checked.unverified.length > 0 : false
  const flag = (usesEngine, ...names) => (usesEngine && hasPay && engineUnverified) || names.some((n) => s[n].status === 'unverified')
  const savingWith = (extraIncomeTax, extraResidentTax = extraIncomeTax) => (hasPay ? Math.max(0, base.total - taxes(pay, rules, extraIncomeTax, extraResidentTax).total) : null)

  // --- family
  const dep = rules.incomeTax.dependents.value
  const abroad = rules.incomeTax.abroad.value
  const [ageFrom, ageTo] = abroad.supportAges
  const claimed = kindsOf(pay.dependents).filter((k) => k !== 'under16')
  const familyKinds = claimed.length ? claimed : ['general']
  const familySaving = hasPay ? Math.max(0, taxes({ ...pay, dependents: [] }, rules).total - taxes({ ...pay, dependents: familyKinds }, rules).total) : null
  const generalCount = familyKinds.filter((k) => k === 'general').length
  const family = {
    id: 'family',
    title: 'Family dependent deduction',
    jp: '扶養控除',
    what: `Supporting family in India lowers your taxable income: ${yen(dep.general)} off for each general dependent for income tax, with other amounts by age.`,
    eligible: { ok: true, text: `Relatives aged ${dep.minAge} or older whose income is under the limit. A relative aged ${ageFrom} to ${ageTo} living abroad counts only if you send them at least ${yen(abroad.minSupport)} in ${year}.` },
    saving: familySaving,
    savingLabel: claimed.length ? `With the ${claimed.length} ${claimed.length === 1 ? 'person' : 'people'} you claim` : 'Example: one general dependent',
    cash: generalCount * abroad.minSupport,
    cashLabel: `To send in ${year} (${yen(abroad.minSupport)} for each relative aged ${ageFrom} to ${ageTo})`,
    risk: 'The money really leaves your account. A claim without proof is refused, and the tax must be paid back.',
    deadline: `Money must reach each person by December 31, ${year}. Papers go to your employer at the year-end adjustment.`,
    steps: [
      `Send at least ${yen(abroad.minSupport)} to each relative aged ${ageFrom} to ${ageTo}, from Japan, within ${year}.`,
      'Use separate accounts: send to each person\'s own bank account. One transfer counts for one person only.',
      'Keep proof for each person: a relationship document with a Japanese translation, and the bank transfer record.',
      'Give the papers to your employer at the year-end adjustment, or file a tax return.',
    ],
    link: rules.incomeTax.abroad.sources[0],
    notes: ['The saving is smaller than the money you send. Only claim people you really support.'],
    unverified: flag(true),
  }

  // --- hometown donation
  const selfPay = v('hometownSelfPay')
  const ht = v('hometownLimit')
  const limit = hasPay ? hometownLimit(pay, rules) : null
  const hometown = {
    id: 'hometown',
    title: 'Hometown tax donation',
    jp: 'ふるさと納税',
    what: `This is NOT a real tax cut. You donate to a city now, and next year's resident tax drops by the donation minus ${yen(selfPay)}. You prepay your tax, pay ${yen(selfPay)} extra, and the city sends a gift.`,
    eligible: { ok: hasPay ? limit.limit > selfPay : null, text: 'Anyone who pays resident tax in Japan. It only works if you are still paying resident tax in Japan next year.' },
    saving: null,
    savingLabel: `No tax is saved. It costs ${yen(selfPay)} and gives a gift.`,
    cash: limit ? limit.limit : null,
    cashLabel: 'Estimated safe limit to donate (you pay it now, and get it back as lower tax)',
    risk: `Above your limit, the extra is simply a donation. The limit is an estimate: stay under it.`,
    deadline: `Donate by December 31, ${year}. The one-stop form has a deadline early in the next January: the city prints the date.`,
    steps: [
      `Donate less than the estimated limit. Formula: resident tax income part × ${pct(ht.capRate)} ÷ (${pct(1 - ht.basicRate)} − income tax rate × ${Number((1 + rules.incomeTax.surtax.value).toFixed(4))}) + ${yen(selfPay)}.`,
      `Up to ${ht.oneStopMaxPlaces} cities and no tax return: send each city the one-stop application.`,
      `More than ${ht.oneStopMaxPlaces} cities, or you file a tax return anyway: claim it in the tax return instead.`,
      'Keep every donation receipt.',
    ],
    link: s.hometownSelfPay.sources[0],
    notes: ['If you file a tax return, one-stop applications are cancelled: put every donation in the return.', 'If you may leave Japan before next January 1, the resident tax part may be lost.'],
    unverified: flag(true, 'hometownSelfPay', 'hometownLimit'),
  }

  // --- iDeCo
  const cap = v('idecoMonthlyCap')
  const newCap = v('idecoCapFromDecember2026')
  const idecoYear = cap * 12
  const payoutAge = v('idecoPayoutAge')
  const ideco = {
    id: 'ideco',
    title: 'iDeCo private pension',
    jp: '個人型確定拠出年金',
    what: `You pay into your own pension account every month. The full amount is deductible from your income for both taxes.`,
    eligible: { ok: true, text: `Company employees in the pension system can join. The cap depends on your employer's pension scheme: ${yen(cap)} a month with no company pension.` },
    saving: savingWith(idecoYear),
    savingLabel: `Paying ${yen(cap)} a month`,
    cash: idecoYear,
    cashLabel: `Locked up each year (normally until age ${payoutAge})`,
    risk: `The money is locked, normally until age ${payoutAge}. Investments can lose value, and the account has fees.`,
    deadline: `Only money paid in during ${year} counts for ${year}. Joining takes time, so start early.`,
    steps: [
      'Before joining, check the rules for leaving Japan: you may not be able to take the money out when you go.',
      'Open an iDeCo account with a bank or broker and choose funds.',
      'Give the payment certificate to your employer at the year-end adjustment.',
    ],
    link: s.idecoMonthlyCap.sources[0],
    notes: [
      'If your income tax is already 0, the benefit is mainly resident tax.',
      ...(hasPay && base.it.tax === 0 ? ['Your estimated income tax is 0 now, so this saving is almost all resident tax.'] : []),
      `From ${yearMonth(newCap.from.slice(0, 7))} the cap is ${yen(newCap.amount)} a month, minus what goes into a company pension. Ask your iDeCo provider from which payment.`,
    ],
    unverified: flag(true, 'idecoMonthlyCap', 'idecoCapFromDecember2026', 'idecoPayoutAge'),
  }

  // --- NISA
  const n = v('nisa')
  const nisa = {
    id: 'nisa',
    title: 'NISA investment account',
    jp: 'NISA',
    what: 'There is no tax on investment gains inside a NISA account. It does not reduce your salary tax.',
    eligible: { ok: true, text: `People living in Japan aged ${n.minAge} or older.` },
    saving: null,
    savingLabel: 'No salary tax is saved. Only future gains are tax-free.',
    cash: null,
    cashLabel: `You choose. Yearly limits: ${yen(n.regular)} regular plus ${yen(n.growth)} growth, ${yen(n.lifetime)} in total.`,
    risk: 'Investments can lose value. A loss in NISA cannot be used to lower other tax.',
    deadline: 'The yearly limit resets each January. Unused room is not carried over.',
    steps: ['Check your broker\'s rules for leaving Japan before you start: you may have to sell or stop.', 'Open one NISA account with a broker or bank.', 'Invest only money you will not need soon.'],
    link: s.nisa.sources[0],
    notes: [],
    unverified: flag(false, 'nisa'),
  }

  // --- life insurance
  const lifeCaps = v('lifeInsuranceCaps')
  const lifeEach = v('lifeInsurancePerType')
  const life = {
    id: 'life',
    title: 'Life insurance deduction',
    jp: '生命保険料控除',
    what: `Premiums on qualifying life, medical and private pension insurance give a deduction of up to ${yen(lifeCaps.incomeTax)} for income tax and ${yen(lifeCaps.residentTax)} for resident tax.`,
    eligible: { ok: null, text: 'Only if you already pay for a qualifying contract. Only qualifying contracts count: the insurer\'s certificate says which.' },
    saving: savingWith(lifeCaps.incomeTax, lifeCaps.residentTax),
    savingLabel: 'At most, with all three kinds at the cap',
    cash: null,
    cashLabel: 'The premiums you already pay',
    risk: 'Never buy insurance just for tax: the premium is far bigger than the saving.',
    deadline: 'Give the insurer\'s certificate to your employer at the year-end adjustment.',
    steps: [
      `Each kind gives up to ${yen(lifeEach.incomeTax)} for income tax (${yen(lifeEach.residentTax)} for resident tax).`,
      'Wait for the deduction certificate from the insurer in autumn.',
      'Hand it in at the year-end adjustment, or file a tax return.',
    ],
    link: s.lifeInsuranceCaps.sources[0],
    notes: [],
    unverified: flag(true, 'lifeInsuranceCaps', 'lifeInsurancePerType'),
  }

  // --- medical
  const med = v('medicalThreshold')
  const self = v('selfMedication')
  const medLine = hasPay ? Math.min(med.amount, Math.floor(base.it.salaryIncome * med.incomeRate)) : null
  const medical = {
    id: 'medical',
    title: 'Medical expense deduction',
    jp: '医療費控除',
    what: `Medical costs over ${yen(med.amount)} in a year, or over ${pct(med.incomeRate)} of your income, whichever is lower, are deductible up to ${yen(med.cap)}.`,
    eligible: { ok: null, text: 'Only in a year with high medical costs that insurance did not pay back. Costs for family you support count too.' },
    saving: null,
    savingLabel: 'Depends on your medical costs',
    cash: null,
    cashLabel: 'Nothing extra: only costs you already had',
    risk: 'None, if you keep the receipts.',
    deadline: `File a tax return for ${year}. It is not done at the year-end adjustment.`,
    steps: [
      ...(medLine != null ? [`Your line is about ${yen(medLine)}: only costs above it are deducted.`] : []),
      'Keep every medical receipt for the year.',
      'Take away anything insurance paid back.',
      'Claim the rest in a tax return.',
    ],
    link: s.medicalThreshold.sources[0],
    notes: [`Alternative: the self-medication deduction, for pharmacy medicine over ${yen(self.threshold)} (up to ${yen(self.cap)}). You need a health check in the year, and you cannot use both.`],
    unverified: flag(hasPay, 'medicalThreshold', 'selfMedication'),
  }

  // --- past years
  const refundYears = v('refundYears')
  const refund = {
    id: 'refund',
    title: 'Refund for past years',
    jp: '還付申告',
    what: `Missed deductions can normally be claimed within ${refundYears} years by filing a tax return.`,
    eligible: { ok: null, text: 'If you missed a deduction you had the right to, with proof from that year.' },
    saving: null,
    savingLabel: 'Depends on what was missed',
    cash: null,
    cashLabel: 'Nothing',
    risk: 'None. You only get back tax you overpaid.',
    deadline: `For ${year}: from January 1, ${year + 1} until December 31, ${year + refundYears}.`,
    steps: ['Find the tax certificate for that year.', 'Collect the proof for the missed deduction.', 'File a refund tax return for that year.'],
    link: s.refundYears.sources[0],
    notes: ['Resident tax for the same year is corrected by your city after the return.'],
    unverified: flag(false, 'refundYears'),
  }

  // --- pension lump sum
  const lump = v('pensionLumpSum')
  const india = v('indiaAgreement')
  const pension = {
    id: 'pension',
    title: 'Pension lump-sum withdrawal',
    jp: '脱退一時金',
    what: `Only after leaving Japan: you can ask for part of your pension payments back. It is capped at ${lump.maxMonths} months of payments.`,
    eligible: { ok: null, text: `Only foreign nationals who have left Japan, paid for ${lump.minMonths} months or more, and have under ${lump.pensionMonths} months in total.` },
    saving: null,
    savingLabel: 'Not a tax saving',
    cash: null,
    cashLabel: 'Nothing',
    risk: 'It erases all your past pension coverage in Japan, not only the months paid out.',
    deadline: `Claim within ${lump.claimYears} years of the day you no longer have an address in Japan.`,
    steps: [
      `Compare first: ${india.country} has a social security agreement with Japan (since ${yearMonth(india.inForce)}), so your months in Japan can count toward a pension later.`,
      'Before leaving, name a tax agent in Japan at your tax office.',
      'After leaving, send the claim to the Japan Pension Service.',
      `${pct(lump.withholding)} income tax is withheld from the Employees' Pension lump sum. A refund can be claimed through your tax agent in Japan, by tax return.`,
    ],
    link: s.pensionLumpSum.sources[0],
    notes: [`With ${lump.pensionMonths} months or more in total, counting agreement months, you cannot take the lump sum.`],
    unverified: flag(false, 'pensionLumpSum', 'indiaAgreement'),
  }

  // --- January 1
  const jan = v('residentTaxDay')
  const janOne = {
    id: 'january1',
    title: `${monthDay(jan)} rule`,
    jp: '賦課期日',
    what: `Resident tax depends on where you live on ${monthDay(jan)}. If you live in Japan that day, your city bills you for the whole year before.`,
    eligible: { ok: null, text: 'Matters only when you move to or leave Japan.' },
    saving: null,
    savingLabel: 'Depends on your leaving date',
    cash: null,
    cashLabel: 'Nothing',
    risk: 'If you leave with resident tax unpaid, it is still owed.',
    deadline: `If leaving Japan, timing matters: your address on ${monthDay(jan)}, ${year + 1} decides the resident tax on your ${year} income.`,
    steps: ['File the moving-out notice at your city office with your real leaving date.', 'Pay the rest of your resident tax before you go, or name a tax agent to pay it.', 'Never file a false moving date.'],
    link: s.residentTaxDay.sources[0],
    notes: [],
    unverified: flag(false, 'residentTaxDay'),
  }

  // --- 5-year rule
  const npr = v('nonPermanentResident')
  const counter = fiveYearCounter(arrivalDate, today, rules)
  const fiveYear = {
    id: 'fiveYear',
    title: `${npr.years}-year rule`,
    jp: '非永住者',
    what: `A foreign national with ${npr.years} years or less in Japan in the last ${npr.within} is normally not taxed on foreign income that is not paid in or sent to Japan.`,
    eligible: {
      ok: counter ? counter.underFive : null,
      text: counter
        ? counter.underFive
          ? `In Japan for ${counter.yearsText} (${counter.daysInJapan.toLocaleString('en-US')} days). ${npr.years} years are reached on ${counter.endsOn}.`
          : `In Japan for ${counter.yearsText}. The ${npr.years} years ended on ${counter.endsOn}: income from every country is now taxed in Japan.`
        : 'Enter the day you arrived in Japan to count.',
    },
    saving: null,
    savingLabel: 'Depends on your foreign income',
    cash: null,
    cashLabel: 'Nothing',
    risk: 'Sending money to Japan in a year you have foreign income can make that income taxable.',
    deadline: counter ? (counter.underFive ? `Ends on ${counter.endsOn}, if you lived in Japan the whole time.` : 'Already ended.') : `${npr.years} years after you arrived.`,
    steps: ['Count every stay in Japan in the last ' + npr.within + ' years, not only this one.', 'Japan income is always taxed. Never hide foreign income.', `Before the ${npr.years} years end, ask the tax office how your income in India will be taxed.`],
    link: s.nonPermanentResident.sources[0],
    notes: [`This is a tax rule. It is not your visa status. ${CONFIRM} for your own case.`],
    unverified: flag(false, 'nonPermanentResident'),
  }

  const cards = [family, ideco, life, hometown, medical, refund, nisa, fiveYear, janOne, pension]
  return cards
    .map((card, i) => ({ card, i }))
    .sort((a, b) => (b.card.saving ?? -1) - (a.card.saving ?? -1) || a.i - b.i)
    .map(({ card }) => card)
}
