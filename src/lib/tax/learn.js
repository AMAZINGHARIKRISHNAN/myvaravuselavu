// The Learn tab: each tax idea in a few plain sentences, one small picture
// built from the year's rules, and an example with the user's own pay.
//
// Every number comes from lib/tax/rules/<year>.js or from the engine. The
// only figures typed here are the made-up pay used when there are no
// payslips yet, and it is always labelled as made up.
import { incomeTax, residentTax, salaryIncome } from './engine'
import { fiveYearCounter } from './saveMore'

export const EXAMPLE_PAY = { gross: 4_000_000, socialInsurance: 600_000, dependents: [] }

const yen = (n) => `¥${Math.round(Number(n) || 0).toLocaleString('en-US')}`
const pct = (r) => `${Number((r * 100).toFixed(3))}%`
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const kindsOf = (dependents = []) => dependents.map((d) => (typeof d === 'string' ? d : d?.kind)).filter((k) => k && k !== 'under16')

// The pay the examples use: the user's, or the made-up one with no payslips.
export function examplePay(input) {
  const gross = Number(input?.gross) || 0
  if (gross <= 0) return { pay: EXAMPLE_PAY, madeUp: true }
  return { pay: { gross, socialInsurance: Number(input.socialInsurance) || 0, dependents: input.dependents || [] }, madeUp: false }
}

const bar = (label, value, text, you = false) => ({ label, value, text, you })

// Topics for the accordion. Each one:
//   { id, title, jp, body: [..], picture, example: { madeUp, lines: [{ label, value }], note }, link }
// picture is { type: 'bars', title, bars: [{ label, value, text, you }] (you: the user's own row) },
//            { type: 'steps', title, steps: [{ label, text, mark }] } or
//            { type: 'boxes', title, boxes: [{ label, jp, value }] }.
export function learnTopics({ year, rules, input, arrivalDate = '', today = '' }) {
  if (!rules) return []
  const { pay, madeUp } = examplePay(input)
  const it = incomeTax(pay, rules)
  const rt = residentTax(pay, rules)
  const r = rules.incomeTax
  const res = rules.residentTax
  const soc = rules.socialInsurance
  const s = rules.saving
  const takeHome = Math.max(0, it.gross - it.deductions.socialInsurance - it.tax - rt.tax)
  const example = (lines, note = '') => ({ madeUp, lines, note })
  const next = year + 1

  // --- income tax bands
  const brackets = r.brackets.value
  const rounding = r.taxableRounding.value
  const bandBars = brackets.map((b, i) => {
    const from = i === 0 ? 0 : brackets[i - 1].upTo + rounding
    const label = Number.isFinite(b.upTo) ? `${yen(from)} to ${yen(b.upTo)}` : `${yen(from)} and up`
    return bar(label, b.rate, pct(b.rate), b.rate === it.rate)
  })
  const bracket = brackets.find((b) => it.taxable <= b.upTo)

  // --- salary deduction
  const table = r.salaryDeduction.value
  const minimum = table.low.find((row) => row.minus)?.minus
  const deductionAt = (gross) => gross - salaryIncome(gross, rules)
  const salaryBars = [
    ...table.bands.filter((b) => Number.isFinite(b.upTo)).map((b) => bar(`Pay ${yen(b.upTo)}`, deductionAt(b.upTo), yen(deductionAt(b.upTo)))),
    bar(`Your pay ${yen(it.gross)}`, deductionAt(it.gross), yen(deductionAt(it.gross)), true),
  ].sort((a, b) => a.value - b.value)
  const topFixed = table.bands.find((b) => b.fixed)?.fixed

  // --- basic deduction
  const basicBands = r.basicDeduction.value.filter((b) => b.amount > 0)
  const basicBars = basicBands.slice(0, 4).map((b, i) => {
    const from = i === 0 ? null : basicBands[i - 1].upTo
    return bar(from == null ? `Income up to ${yen(b.upTo)}` : `Up to ${yen(b.upTo)}`, b.amount, yen(b.amount), b.amount === it.deductions.basic)
  })
  const residentBasic = res.basicDeduction.value[0].amount

  // --- social insurance
  const employment = soc.employment.value.at(-1)
  const child = soc.childSupportEmployee.value
  const socialBars = [
    bar('Pension (your half)', soc.pensionEmployee.value, pct(soc.pensionEmployee.value)),
    bar('Employment insurance', employment.rate, pct(employment.rate)),
    bar('Child support levy (your half)', child.rate, pct(child.rate)),
  ]

  // --- dependents
  const dep = r.dependents.value
  const abroad = r.abroad.value
  const [ageFrom, ageTo] = abroad.supportAges
  const [specFrom, specTo] = dep.specificAges
  const depBars = [
    bar(`General (age ${dep.minAge}+)`, dep.general, yen(dep.general)),
    bar(`Age ${specFrom} to ${specTo}`, dep.specific, yen(dep.specific)),
    bar(`Age ${dep.elderlyAge}+`, dep.elderly, yen(dep.elderly)),
  ]
  const claimed = kindsOf(pay.dependents)
  const exampleKinds = claimed.length ? claimed : ['general']
  const taxOf = (dependents) => incomeTax({ ...pay, dependents }, rules).tax + residentTax({ ...pay, dependents }, rules).tax
  const familySaving = Math.max(0, taxOf([]) - taxOf(exampleKinds))

  // --- residency
  const npr = s.nonPermanentResident.value
  const counter = fiveYearCounter(arrivalDate, today, rules)

  // --- leaving
  const lump = s.pensionLumpSum.value
  const day = s.residentTaxDay.value
  const jan1 = `${MONTHS[day.month - 1]} ${day.day}`
  const refundYears = s.refundYears.value
  const med = s.medicalThreshold.value
  const oneStop = s.hometownLimit.value.oneStopMaxPlaces

  return [
    {
      id: 'payslip',
      title: 'How my payslip works',
      jp: '給与明細',
      body: [
        'Your company takes three things out of your pay before you get it: social insurance, income tax and resident tax.',
        'Income tax on each payslip is only a monthly guess. The exact yearly amount is fixed in December.',
      ],
      picture: {
        type: 'bars',
        title: 'Where one year of pay goes',
        bars: [
          bar('Take-home', takeHome, yen(takeHome), true),
          bar('Social insurance', it.deductions.socialInsurance, yen(it.deductions.socialInsurance)),
          bar('Resident tax', rt.tax, yen(rt.tax)),
          bar('Income tax', it.tax, yen(it.tax)),
        ],
      },
      example: example(
        [
          { label: 'Pay before anything is taken', value: yen(it.gross) },
          { label: 'Social insurance', value: `−${yen(it.deductions.socialInsurance)}` },
          { label: 'Income tax', value: `−${yen(it.tax)}` },
          { label: 'Resident tax', value: `−${yen(rt.tax)}` },
          { label: 'Take-home', value: yen(takeHome) },
        ],
        `Resident tax here is the bill for ${year} income. It is taken from pay in the year after.`
      ),
      link: r.salaryDeduction.sources[0],
    },
    {
      id: 'brackets',
      title: 'Income tax brackets',
      jp: '所得税の税率',
      body: [
        'Income tax is charged on taxable income: pay minus all deductions. The rate goes up in steps.',
        `A higher rate applies only to the yen above each step, never to all of your income. A ${pct(r.surtax.value)} surtax is added on top of the tax.`,
      ],
      picture: { type: 'bars', title: 'Rate for each band of taxable income', bars: bandBars },
      example: example([
        { label: 'Taxable income', value: yen(it.taxable) },
        { label: 'Your top band', value: pct(it.rate) },
        { label: `Tax: ${pct(bracket.rate)} of it${bracket.minus ? `, minus ${yen(bracket.minus)}` : ''}`, value: yen(it.baseTax) },
        { label: `With the ${pct(r.surtax.value)} surtax`, value: yen(it.tax) },
      ]),
      link: r.brackets.sources[0],
    },
    {
      id: 'salaryDeduction',
      title: 'Salary deduction',
      jp: '給与所得控除',
      body: [
        'Employees cannot deduct real work costs. Instead, a fixed amount set by a table is taken off your pay automatically.',
        `It is at least ${yen(minimum)} and at most ${yen(topFixed)}. What is left is called salary income.`,
      ],
      picture: { type: 'bars', title: 'Deduction at different pay levels', bars: salaryBars },
      example: example([
        { label: 'Pay for the year', value: yen(it.gross) },
        { label: 'Salary deduction', value: `−${yen(deductionAt(it.gross))}` },
        { label: 'Salary income', value: yen(it.salaryIncome) },
      ]),
      link: r.salaryDeduction.sources[0],
    },
    {
      id: 'basicDeduction',
      title: 'Basic deduction',
      jp: '基礎控除',
      body: [
        'Everyone gets this deduction without asking. It gets smaller as income goes up.',
        `Resident tax has its own, smaller basic deduction: ${yen(residentBasic)} for most people.`,
      ],
      picture: { type: 'bars', title: 'Basic deduction for income tax, by income', bars: basicBars },
      example: example([
        { label: 'Salary income', value: yen(it.salaryIncome) },
        { label: 'Basic deduction, income tax', value: yen(it.deductions.basic) },
        { label: 'Basic deduction, resident tax', value: yen(rt.deductions?.basic ?? 0) },
      ]),
      link: r.basicDeduction.sources[0],
    },
    {
      id: 'residentTax',
      title: 'Resident tax and why it starts late',
      jp: '住民税',
      body: [
        `Resident tax is paid to your city: ${pct(res.rate.value)} of taxable income plus a flat ${yen(res.flat.value)}.`,
        `It is worked out from last year's income, so in your first year in Japan there is none. It starts in the June after, and the bill goes to the city you live in on ${jan1}.`,
      ],
      picture: {
        type: 'steps',
        title: `Resident tax on ${year} income`,
        steps: [
          { label: `${year}`, text: 'You earn the income. No resident tax on it yet.' },
          { label: `${jan1}, ${next}`, text: 'The city you live in this day sends the bill.', mark: true },
          { label: `June ${next} to May ${next + 1}`, text: 'Taken from your pay in 12 parts.' },
        ],
      },
      example: example([
        { label: `Resident tax on ${year} income`, value: yen(rt.tax) },
        { label: `Each month from June ${next}, about`, value: yen(rt.tax / 12) },
      ]),
      link: res.rate.sources[0],
    },
    {
      id: 'socialInsurance',
      title: 'Social insurance',
      jp: '社会保険料',
      body: [
        'Pension, health insurance and employment insurance. Your company pays about the same again on top.',
        'Everything you pay is deducted from income before tax. The health insurance rate depends on your insurer, so it is not shown here.',
      ],
      picture: { type: 'bars', title: 'Your share, as a part of pay', bars: socialBars },
      example: example([
        { label: 'Social insurance paid in the year', value: yen(it.deductions.socialInsurance) },
        { label: 'As a part of your pay', value: pct(it.gross ? it.deductions.socialInsurance / it.gross : 0) },
      ]),
      link: soc.pensionTotal.sources[0],
    },
    {
      id: 'yearEnd',
      title: 'Year-end adjustment',
      jp: '年末調整',
      body: [
        'In December your company works out your exact income tax for the year and compares it with what was taken each month.',
        'Too much taken: you get a refund in your pay. Too little: the rest is taken. Family and insurance deductions are claimed here, so hand in the forms on time.',
      ],
      picture: {
        type: 'steps',
        title: 'The year for an employee',
        steps: [
          { label: 'Every month', text: 'A guessed amount of income tax is taken from pay.' },
          { label: 'Around November', text: 'You give your company the family and insurance forms.', mark: true },
          { label: 'December pay', text: 'The exact tax is worked out. Refund or extra charge.' },
        ],
      },
      example: example([{ label: `Income tax for all of ${year} should come to about`, value: yen(it.tax) }], 'Compare it with the tax certificate you get after the adjustment.'),
      link: r.finalRounding.sources[0],
    },
    {
      id: 'certificate',
      title: 'Tax certificate',
      jp: '源泉徴収票',
      body: [
        'One page from your company after the year-end adjustment. It shows your pay, your deductions and the income tax for the year.',
        'Keep it. You need it for a tax return, a visa renewal, a loan, or when you change jobs.',
      ],
      picture: {
        type: 'boxes',
        title: 'The four boxes to read',
        boxes: [
          { label: 'Pay for the year', jp: '支払金額', value: yen(it.gross) },
          { label: 'After the salary deduction', jp: '給与所得控除後の金額', value: yen(it.salaryIncome) },
          { label: 'Total of deductions', jp: '所得控除の額の合計額', value: yen(it.deductions.total) },
          { label: 'Income tax taken', jp: '源泉徴収税額', value: yen(it.tax) },
        ],
      },
      example: example([{ label: 'The boxes above use', value: madeUp ? 'made-up pay' : 'your pay' }], 'Small differences from the real page are normal: this is an estimate.'),
      link: r.salaryDeduction.sources[1] || r.salaryDeduction.sources[0],
    },
    {
      id: 'taxReturn',
      title: 'Tax return',
      jp: '確定申告',
      body: [
        'Most employees do not file one: the year-end adjustment is enough.',
        `You file one to claim things your company cannot handle, such as medical costs over ${yen(med.amount)}, hometown donations to more than ${oneStop} cities, or a deduction you missed. A refund can be claimed for ${refundYears} years.`,
      ],
      picture: {
        type: 'steps',
        title: `A refund return for ${year}`,
        steps: [
          { label: `January 1, ${next}`, text: 'First day you can file it.' },
          { label: 'When you file', text: 'Send the tax certificate figures and the proof. Online or at the tax office.', mark: true },
          { label: `December 31, ${year + refundYears}`, text: 'Last day. After this the refund is lost.' },
        ],
      },
      example: example([{ label: `Income tax for ${year}: the most a return could give back`, value: yen(it.tax) }], 'A return also lowers the resident tax your city bills.'),
      link: s.refundYears.sources[0],
    },
    {
      id: 'dependentsAbroad',
      title: 'Dependents abroad',
      jp: '扶養控除（国外居住親族）',
      body: [
        `Family you support lowers your taxable income, even if they live in India. They must be ${dep.minAge} or older with income under ${yen(r.dependentIncomeLimit.value)}.`,
        `A relative aged ${ageFrom} to ${ageTo} abroad counts only if you send them at least ${yen(abroad.minSupport)} in the year. You always need proof of the relationship and of each transfer.`,
      ],
      picture: { type: 'bars', title: 'Income tax deduction for one person', bars: depBars },
      example: example(
        [
          { label: claimed.length ? `Tax saved with the ${claimed.length} you claim` : 'Tax saved by one general dependent', value: yen(familySaving) },
          { label: 'Tax with nobody claimed', value: yen(taxOf([])) },
        ],
        'The saving is always smaller than the money you send.'
      ),
      link: r.abroad.sources[0],
    },
    {
      id: 'residency',
      title: 'Residency status',
      jp: '非永住者',
      body: [
        'For tax, what counts is how long you have lived in Japan. It is not your visa.',
        `A foreign national with ${npr.years} years or less in Japan in the last ${npr.within} is a non-permanent resident: foreign income is normally taxed only if it is paid in or sent to Japan. After that, income from every country is taxed.`,
      ],
      picture: {
        type: 'steps',
        title: 'What Japan taxes',
        steps: [
          { label: `First ${npr.years} years`, text: 'Japan income, plus foreign income paid in or sent to Japan.', mark: counter ? counter.underFive : false },
          { label: `After ${npr.years} years`, text: 'All income, from every country.', mark: counter ? !counter.underFive : false },
        ],
      },
      example: counter
        ? { madeUp: false, lines: [{ label: 'Time in Japan', value: counter.yearsText }, { label: `${npr.years} years reached on`, value: counter.endsOn }], note: 'Counted from your arrival date. Earlier stays add to it.' }
        : { madeUp: false, lines: [], note: 'Enter the day you arrived in Japan on the Save more tab to see your own count.' },
      link: s.nonPermanentResident.sources[0],
    },
    {
      id: 'leaving',
      title: 'Leaving Japan',
      jp: '出国',
      body: [
        `Resident tax follows ${jan1}: if you live in Japan that day, you owe the full bill for the year before, even after you leave.`,
        `The pension lump sum can be claimed only after leaving, within ${lump.claimYears} years, for at most ${lump.maxMonths} months, with ${pct(lump.withholding)} tax withheld. It erases your pension record, so compare first.`,
      ],
      picture: {
        type: 'steps',
        title: 'In order',
        steps: [
          { label: 'Before leaving', text: 'Moving-out notice at the city office. Name a tax agent. Settle resident tax.', mark: true },
          { label: 'Last pay', text: 'Your company does a year-end adjustment for the part of the year you worked.' },
          { label: `Within ${lump.claimYears} years`, text: 'Decide on the pension lump sum, or keep the months for a pension.' },
        ],
      },
      example: example([{ label: `Resident tax on ${year} income, still owed if you leave after ${jan1}, ${next}`, value: yen(rt.tax) }]),
      link: s.residentTaxDay.sources[0],
    },
  ]
}
