// Words for the Tax tab. Every number comes from the year's rules, never
// from here.
import { sentYear } from '../../lib/tax/family'

export const yen = (n) => `¥${Math.round(Number(n) || 0).toLocaleString('en-US')}`

export const RELATION_LABEL = {
  father: 'Father',
  mother: 'Mother',
  sister: 'Sister',
  brother: 'Brother',
  grandfather: 'Grandfather',
  grandmother: 'Grandmother',
  spouse: 'Spouse',
  child: 'Child',
  other: 'Other relative',
}

export const EXCEPTION_LABEL = {
  none: 'No exception',
  student: 'Left Japan to study',
  disability: 'Has a disability',
}

export const SLOT_LABEL = {
  relationship: 'Relationship proof',
  translation: 'Japanese translation',
  exception: 'Proof of study or disability',
}

export function kindLabel(kind, rules) {
  const dep = rules?.incomeTax.dependents.value
  if (!dep) return ''
  const [s0, s1] = dep.specificAges
  return {
    general: 'General dependent',
    specific: `Specific dependent (${s0} to ${s1})`,
    elderly: `Elderly dependent (${dep.elderlyAge}+)`,
    elderlyLivingTogether: `Elderly parent living with you (${dep.elderlyAge}+)`,
    under16: `Under ${dep.minAge}`,
  }[kind] || ''
}

// The rule that applies, in one sentence.
export function ruleSentence(rule, year, rules) {
  const dep = rules.incomeTax.dependents.value
  const { supportAges: [a0, a1], minSupport } = rules.incomeTax.abroad.value
  switch (rule.band) {
    case 'support':
      return `Lives abroad, age ${a0} to ${a1}: at least ${yen(minSupport)} must reach them from Japan in ${year}.`
    case 'proof':
      return rule.excepted
        ? `Age ${a0} to ${a1} with an exception: no minimum, but the proof of study or disability is needed.`
        : `Age ${dep.minAge} to ${a0 - 1} or ${a1 + 1}+: no minimum amount. Keep proof that you support them.`
    case 'under16':
      return `Under ${dep.minAge} on December 31: no income tax deduction. Kept for resident tax.`
    default:
      return 'Add the date of birth to see which rule applies.'
  }
}

export const STATUS_STYLE = {
  ready: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  action: 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
  no: 'bg-red-500/15 text-red-700 dark:text-red-300',
}

// YYYY-MM-DD in Japan, whatever the phone's time zone.
const japanDay = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)

// The day a transfer was sent.
export function sentDay(t) {
  const v = t?.date
  const d = v ? (typeof v.toDate === 'function' ? v.toDate() : new Date(v)) : null
  return d && !Number.isNaN(d.getTime()) ? japanDay(d) : 'No date'
}

export const inYear = (t, year) => sentYear(t) === year

export const todayInJapan = () => japanDay(new Date())
