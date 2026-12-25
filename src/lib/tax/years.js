// The tax years offered on the Tax tab.
import { ruleYears } from './rules'

export const japanYear = (now = new Date()) =>
  Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric' }).format(now))

// Years with checked rules, plus this year and last year (shown with a
// warning when they have none).
export function yearChoices(now = new Date()) {
  const y = japanYear(now)
  return [...new Set([...ruleYears(), y, y - 1])].sort((a, b) => b - a)
}
