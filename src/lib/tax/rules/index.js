// The tax years the app has checked rules for. A year missing here has none:
// callers show noRulesWarning(year) instead of borrowing another year's.
import rules2026 from './2026'

const RULES = { 2026: rules2026 }

export const ruleYears = () => Object.keys(RULES).map(Number).sort((a, b) => a - b)

export const rulesFor = (year) => RULES[Number(year)] ?? null

export const noRulesWarning = (year) =>
  `No checked tax rules for ${year} yet, so no tax figures are shown. Rules exist for ${ruleYears().join(', ')}.`

// Every rule in a year, as [path, rule] pairs: for a sources list, and for
// tests that check each one carries a source and a date.
export function allRules(rules) {
  const out = []
  for (const [section, group] of Object.entries(rules || {})) {
    if (!group || typeof group !== 'object' || Array.isArray(group)) continue
    for (const [name, r] of Object.entries(group)) {
      if (r && typeof r === 'object' && 'value' in r && 'sources' in r) out.push([`${section}.${name}`, r])
    }
  }
  return out
}
