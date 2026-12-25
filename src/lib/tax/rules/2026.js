// Tax rules for income earned in 2026: income tax for 2026 (令和8年分) and the
// resident tax charged on it from June 2027 (令和9年度).
//
// Every number the Tax tab uses comes from this file. Each rule carries the
// page it was read from and the day it was checked:
//
//   official    read on a government page (National Tax Agency, Ministry of
//               Finance, Ministry of Health, Japan Pension Service, a city)
//   derived     follows directly from official figures (the page gives the
//               parts, not the sum)
//   unverified  standard practice, but not yet read on an official page. The
//               engine reports every unverified rule it used, so a screen can
//               say "Confirm with the tax office".
//
// A year with no file here has no rules at all: the engine refuses to guess
// from another year.

const CHECKED = '2026-12-26'

const NTA_QA = 'https://www.nta.go.jp/users/gensen/2026kiso/pdf/0026005-024.pdf'
const NTA_SALARY = 'https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1410.htm'
const NTA_BASIC = 'https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1199.htm'
const NTA_DEPENDENT = 'https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1180.htm'
const NTA_RATES = 'https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/2260.htm'
const MOF_OUTLINE = 'https://www.mof.go.jp/tax_policy/tax_reform/outline/fy2026/08taikou_gaiyou.htm'
const CITY_ITABASHI = 'https://www.city.itabashi.tokyo.jp/tetsuduki/zei/shiryo/1066813.html'
const CITY_CHIBA = 'https://www.city.chiba.jp/zaiseikyoku/zeimu/kazeikanri/zeiseikaiseijuminzei2027.html'
const CITY_CHIBA_CALC = 'https://www.city.chiba.jp/zaiseikyoku/zeimu/kazeikanri/kojinshotokuwarisanshutu.html'
const CITY_FUNABASHI = 'https://www.city.funabashi.lg.jp/kurashi/zei/001/03/p149800.html'
const CITY_MEGURO_FLAT = 'https://www.city.meguro.tokyo.jp/zeimu/kurashi/juuminzei/kaiseiten.html'
const MHLW_EMPLOYMENT = 'https://www.mhlw.go.jp/content/001692566.pdf'
const NENKIN = 'https://www.nenkin.go.jp/service/kounen/hokenryo/ryogaku/ryogakuhyo/index.html'
const KYOUKAI_CHILD = 'https://www.kyoukaikenpo.or.jp/about/business/insurance_rate/003/index.html'

// Pages for the Save more and Learn tabs.
const NTA_HOMETOWN = 'https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1155.htm'
const CITY_KOBE_HOMETOWN = 'https://www.city.kobe.lg.jp/documents/2066/20261125134011.pdf'
const NTA_LIFE = 'https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1140.htm'
const NTA_MEDICAL = 'https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1120.htm'
const NTA_SELF_MEDICATION = 'https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1129.htm'
const NTA_REFUND = 'https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/2030.htm'
const NTA_RESIDENCY = 'https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/2010.htm'
const NTA_NISA = 'https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1535.htm'
const MHLW_IDECO = 'https://www.mhlw.go.jp/web_magazine/column/20261020.html'
const MHLW_IDECO_2025 = 'https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/nenkin/nenkin/kyoshutsu/2025kaisei.html'
const NENKIN_LUMP_SUM = 'https://www.nenkin.go.jp/international/english/japanese-system/benefit/payment.files/A.pdf'
const NENKIN_LUMP_SUM_PAGE = 'https://www.nenkin.go.jp/service/jukyu/tetsuduki/sonota-kyufu/20140710.html'
const NENKIN_AGREEMENTS = 'https://www.nenkin.go.jp/service/shaho-kyotei/kunibetsu/kyoteitimesystem.html'
const NENKIN_INDIA = 'https://www.nenkin.go.jp/service/shaho-kyotei/kunibetsu/notice/india.html'
const CITY_KUMAMOTO_LEAVING = 'https://www.city.kumamoto.jp/kiji00326380/index.html'

const rule = (value, sources, status = 'official', note = '') => ({
  value,
  year: 2026,
  sources: Array.isArray(sources) ? sources : [sources],
  checked: CHECKED,
  status,
  ...(note ? { note } : {}),
})

// Gross salary to salary income, for 2026 and 2027.
//   low:    the special amounts under 2,200,000 (Q&A Q3-1 and 1410 note 2).
//   bands:  the deduction from 2,200,000 up (1410).
//   step:   under 6,600,000 the official table (所得税法 別表第五) works in
//           4,000-yen rows: gross is rounded down to a multiple of 4,000 first.
const salaryDeduction = rule(
  {
    low: [
      { below: 741_000, income: 0 },
      { below: 2_191_000, minus: 740_000 },
      { below: 2_193_000, income: 1_451_000 },
      { below: 2_196_000, income: 1_453_000 },
      { below: 2_200_000, income: 1_456_000 },
    ],
    bands: [
      { upTo: 3_600_000, rate: 0.3, add: 80_000 },
      { upTo: 6_600_000, rate: 0.2, add: 440_000 },
      { upTo: 8_500_000, rate: 0.1, add: 1_100_000 },
      { upTo: Infinity, fixed: 1_950_000 },
    ],
    step: { below: 6_600_000, size: 4_000 },
  },
  [NTA_SALARY, NTA_QA],
  'official',
  'The 4,000-yen rows come from 所得税法 別表第五, which the National Tax Agency page points to but does not print.'
)

export default {
  year: 2026,
  label: '2026 income (income tax 2026, resident tax from June 2027)',
  checked: CHECKED,

  incomeTax: {
    salaryDeduction,
    stepRounding: rule(
      salaryDeduction.value.step,
      [NTA_SALARY],
      'unverified',
      'Matches the expected test results. Read the official 別表第五 table to confirm.'
    ),
    basicDeduction: rule(
      [
        { upTo: 4_890_000, amount: 1_040_000 },
        { upTo: 6_550_000, amount: 670_000 },
        { upTo: 23_500_000, amount: 620_000 },
        { upTo: 24_000_000, amount: 480_000 },
        { upTo: 24_500_000, amount: 320_000 },
        { upTo: 25_000_000, amount: 160_000 },
        { upTo: Infinity, amount: 0 },
      ],
      [NTA_BASIC, MOF_OUTLINE]
    ),
    dependents: rule(
      { general: 380_000, specific: 630_000, elderly: 480_000, elderlyLivingTogether: 580_000, minAge: 16, specificAges: [19, 22], elderlyAge: 70 },
      [NTA_DEPENDENT]
    ),
    dependentIncomeLimit: rule(620_000, [NTA_DEPENDENT, NTA_QA]),
    dependentSalaryOnlyLimit: rule(1_360_000, [NTA_DEPENDENT, CITY_FUNABASHI], 'derived', '620,000 income + 740,000 minimum salary deduction.'),
    // Relatives living outside Japan (国外居住親族).
    abroad: rule(
      { supportAges: [30, 69], minSupport: 380_000, exceptions: ['student', 'disability'] },
      [NTA_DEPENDENT]
    ),
    brackets: rule(
      [
        { upTo: 1_949_000, rate: 0.05, minus: 0 },
        { upTo: 3_299_000, rate: 0.1, minus: 97_500 },
        { upTo: 6_949_000, rate: 0.2, minus: 427_500 },
        { upTo: 8_999_000, rate: 0.23, minus: 636_000 },
        { upTo: 17_999_000, rate: 0.33, minus: 1_536_000 },
        { upTo: 39_999_000, rate: 0.4, minus: 2_796_000 },
        { upTo: Infinity, rate: 0.45, minus: 4_796_000 },
      ],
      [NTA_RATES]
    ),
    taxableRounding: rule(1_000, [NTA_RATES]),
    surtax: rule(0.021, [NTA_RATES], 'official', 'Reconstruction surtax, 2013 to 2037. From 2027 it is split with a new defence surtax; the total stays the same.'),
    finalRounding: rule(100, [NTA_QA], 'unverified', 'Year-end adjustment rounds the yearly tax down to 100 yen. Not printed on the pages read.'),
  },

  residentTax: {
    salaryDeduction: rule(salaryDeduction.value, [CITY_ITABASHI, CITY_CHIBA, CITY_FUNABASHI], 'official', 'The 740,000 minimum also applies to resident tax for June 2027 and June 2028.'),
    rate: rule(0.1, [CITY_CHIBA_CALC], 'official', 'City and prefecture shares differ by city (6%+4%, or 8%+2% in big cities); the total is 10%.'),
    flat: rule(5_000, [CITY_MEGURO_FLAT], 'official', 'Tokyo wards: 3,000 + 1,000 + 1,000 forest tax. Some cities add more, so it can be changed.'),
    basicDeduction: rule(
      [
        { upTo: 24_000_000, amount: 430_000 },
        { upTo: 24_500_000, amount: 290_000 },
        { upTo: 25_000_000, amount: 150_000 },
        { upTo: Infinity, amount: 0 },
      ],
      [CITY_CHIBA_CALC, CITY_ITABASHI]
    ),
    dependents: rule({ general: 330_000, specific: 450_000, elderly: 380_000, elderlyLivingTogether: 450_000 }, [CITY_CHIBA_CALC]),
    dependentIncomeLimit: rule(620_000, [CITY_ITABASHI, CITY_CHIBA, CITY_FUNABASHI]),
    adjustment: rule(
      {
        rate: 0.05,
        threshold: 2_000_000,
        floor: 50_000,
        maxIncome: 25_000_000,
        differences: { basic: 50_000, general: 50_000, specific: 180_000, elderly: 100_000, elderlyLivingTogether: 130_000 },
      },
      [CITY_CHIBA_CALC]
    ),
    taxableRounding: rule(1_000, [CITY_CHIBA_CALC], 'unverified', 'Taxable income rounded down to 1,000 yen.'),
    incomePartRounding: rule(100, [CITY_CHIBA_CALC], 'unverified', 'Each part rounded down to 100 yen. Cities round the city and prefecture parts separately, so a real bill can differ by up to 200 yen.'),
    // No resident tax at low income. Counted people = you + dependents,
    // children under 16 included. Figures for most big cities (1級地).
    exemptFlat: rule({ perPerson: 350_000, add: 310_000, single: 450_000 }, [CITY_MEGURO_FLAT]),
    exemptIncomePart: rule({ perPerson: 350_000, add: 420_000, single: 450_000 }, [CITY_MEGURO_FLAT], 'unverified', 'Income-part limit for big cities. Smaller towns use lower figures.'),
  },

  socialInsurance: {
    pensionTotal: rule(0.183, [NENKIN]),
    pensionEmployee: rule(0.0915, [NENKIN], 'derived', 'Half of 18.3%: employer and employee pay equal shares.'),
    pensionTopGrade: rule(650_000, [NENKIN]),
    employment: rule(
      [
        { from: '2025-04', rate: 0.0055 },
        { from: '2026-04', rate: 0.005 },
      ],
      [MHLW_EMPLOYMENT]
    ),
    childSupportTotal: rule({ from: '2026-04', rate: 0.0023 }, [KYOUKAI_CHILD]),
    childSupportEmployee: rule({ from: '2026-04', rate: 0.00115 }, [KYOUKAI_CHILD], 'derived', 'Half of 0.23%, shared with the employer. The page gives the total only.'),
    nursingCareAge: rule(40, [KYOUKAI_CHILD], 'unverified', 'Nursing care insurance from age 40. Not read on the page cited.'),
  },

  // Legal ways to pay less, and the rules for leaving Japan. Used by the
  // Save more and Learn tabs and the calculator.
  saving: {
    hometownSelfPay: rule(2_000, [NTA_HOMETOWN]),
    hometownLimit: rule(
      { capRate: 0.2, basicRate: 0.1, oneStopMaxPlaces: 5, roundTo: 1_000 },
      [CITY_KOBE_HOMETOWN, NTA_HOMETOWN, CITY_CHIBA_CALC],
      'official',
      'Estimate formula printed by Kobe city: income part x 20% / (90% - income tax rate x 1.021) + 2,000. The income tax rate is the band for resident-tax taxable income minus the personal deduction differences. The city calls it a guide only. roundTo is the app rounding the guide down, not a rule. From donations made in 2027 the special part is also capped at 1,930,000.'
    ),
    idecoMonthlyCap: rule(
      23_000,
      [MHLW_IDECO, MHLW_IDECO_2025],
      'official',
      'Company employee with no company pension, for money paid in during 2026. The cap depends on the employer pension scheme. The law changed on December 1, 2026: see idecoCapFromDecember2026.'
    ),
    idecoCapFromDecember2026: rule(
      { from: '2026-12-01', amount: 62_000 },
      [MHLW_IDECO, MHLW_IDECO_2025],
      'official',
      'One shared cap: 62,000 a month minus what goes into a company pension. The ministry pages do not say which monthly payment is the first at the new cap, so it is not used for the 2026 estimate.'
    ),
    idecoPayoutAge: rule(60, [MHLW_IDECO], 'official', 'Paid out from age 60 as a general rule.'),
    lifeInsuranceCaps: rule({ incomeTax: 120_000, residentTax: 70_000 }, [NTA_LIFE, CITY_CHIBA_CALC], 'official', 'Maximum total deduction, contracts from 2012 on.'),
    lifeInsurancePerType: rule(
      { incomeTax: 40_000, residentTax: 28_000, types: 3 },
      [NTA_LIFE, CITY_CHIBA_CALC],
      'official',
      'Each of the three kinds (life, care and medical, private pension), contracts from 2012 on. A higher life amount exists for people with a dependent under 23; it is not used here.'
    ),
    medicalThreshold: rule(
      { amount: 100_000, incomeRate: 0.05, cap: 2_000_000 },
      [NTA_MEDICAL],
      'official',
      'Deduction = costs not paid back by insurance, minus the lower of 100,000 and 5% of total income, up to 2,000,000.'
    ),
    selfMedication: rule({ threshold: 12_000, cap: 88_000 }, [NTA_SELF_MEDICATION], 'official', 'Cannot be used together with the medical expense deduction. You must have had a health check or similar in the year.'),
    refundYears: rule(5, [NTA_REFUND], 'official', 'A refund return can be filed for 5 years from January 1 of the following year.'),
    nisa: rule({ regular: 1_200_000, growth: 2_400_000, lifetime: 18_000_000, lifetimeGrowth: 12_000_000, minAge: 18 }, [NTA_NISA]),
    nonPermanentResident: rule({ years: 5, within: 10 }, [NTA_RESIDENCY]),
    pensionLumpSum: rule(
      { claimYears: 2, maxMonths: 60, minMonths: 6, withholding: 0.2042, pensionMonths: 120 },
      [NENKIN_LUMP_SUM, NENKIN_LUMP_SUM_PAGE],
      'official',
      'Japan Pension Service guide for foreigners leaving Japan. 20.42% is withheld on the Employees Pension lump sum only.'
    ),
    indiaAgreement: rule({ country: 'India', inForce: '2016-10', totalization: true }, [NENKIN_AGREEMENTS, NENKIN_INDIA, NENKIN_LUMP_SUM]),
    residentTaxDay: rule({ month: 1, day: 1 }, [CITY_KUMAMOTO_LEAVING], 'official', 'Resident tax is charged by the city you live in on January 1, on the income of the year before.'),
  },
}
