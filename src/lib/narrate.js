// Turning forecast signals into a sentence.
//
// THE NUMBERS ARE ALREADY DECIDED. Nothing here computes, rounds differently,
// or reinterprets — forecast.js produced the figures and this only chooses
// words for them. That separation is the whole design: if a sentence is ever
// wrong, it is wrong in the phrasing, never in the arithmetic, and the raw
// panel on Review shows exactly what these sentences were built from.
//
// This layer needs no key, no network and no model. It is what ships when AI is
// off, unavailable, or fails — never a degraded fallback but the baseline that
// the AI layer merely rephrases.
//
// FRAMING, applied everywhere below:
//   · estimates, not instructions — "on track to", "projected", never "you
//     will" and never "move money into savings". This app is not an adviser.
//   · a null signal is not narrated at all. "Unknown" is noise; silence is the
//     honest response to having nothing to say.
import { formatByCountry } from './format'

const money = (amount, currency) => formatByCountry(Math.round(Math.abs(amount || 0)), currency)

const ordinal = (n) => {
  const s = ['th', 'st', 'nd', 'rd']
  const v = n % 100
  return n + (s[(v - 20) % 10] || s[v] || s[0])
}

// One plain voice. The figures come from forecast.js untouched; only the
// wording is chosen here.
const PHRASES = {
  monthEnd: (s) =>
    s.projectedLeftover !== null
      ? `On track to finish the month with ${money(s.projectedLeftover, s.currency)} left.`
      : `On pace to spend ${money(s.projectedSpend, s.currency)} this month.`,
  budgetBurn: (s) =>
    s.exceeded
      ? `${s.category} is ${money(s.remaining, s.currency)} over its budget.`
      : `At this pace the ${s.category.toLowerCase()} budget runs out around the ${ordinal(s.crossesOnDay)}.`,
  categoryAnomaly: (s) =>
    `${s.category} is ${Math.round(Math.abs(s.ratio) * 100)}% ${s.direction === 'up' ? 'above' : 'below'} your usual.`,
  passOutlook: (s) =>
    s.brokenEven
      ? 'The commuter pass has paid for itself; every further trip is a saving.'
      : `${s.tripsToBreakEven} more trips and the commuter pass pays for itself.`,
  salaryRunway: (s) =>
    s.shortfall > 0
      ? `At this rate you fall ${money(s.shortfall, s.currency)} short before salary day.`
      : `At this pace you are covered until salary day, ${s.daysToSalary} days away.`,
}

// Should this signal be spoken at all?
//
// A signal whose key figure is null has nothing to say, and saying "unknown"
// would be noise dressed as insight. Silence is the honest answer.
export function isNarratable(signal) {
  if (!signal?.kind) return false
  switch (signal.kind) {
    case 'monthEnd':
      // Zero projected spend on an empty month is not news.
      return signal.projectedSpend > 0 || signal.projectedLeftover !== null
    case 'budgetBurn':
      // Either it is over, or there is a date to name. A budget the pace will
      // never reach is the good case and needs no sentence.
      return signal.exceeded || (signal.withinMonth && signal.crossesOnDay !== null)
    case 'categoryAnomaly':
      return Number.isFinite(signal.ratio)
    case 'passOutlook':
      return signal.tripsToBreakEven !== null && !signal.expired
    case 'salaryRunway':
      // Nothing to say without a balance to judge against.
      return signal.available !== null && signal.daysToSalary !== null
    default:
      return false
  }
}

// One signal, one sentence.
export function narrateSignal(signal) {
  if (!isNarratable(signal)) return null
  const phrase = PHRASES[signal.kind]
  if (!phrase) return null
  try {
    const text = phrase(signal)
    return typeof text === 'string' && text.trim() ? text.trim() : null
  } catch {
    // A malformed signal must not take a screen down for the sake of a sentence.
    return null
  }
}

// Every narratable signal, most significant first.
//
// Ordered by what a person would want to hear first rather than by the order
// the engine happens to produce: money running out beats a budget date, which
// beats an interesting-but-harmless category shift.
const PRIORITY = ['salaryRunway', 'budgetBurn', 'monthEnd', 'categoryAnomaly', 'passOutlook']

export function narrateAll(signals = [], { limit = 3 } = {}) {
  return signals
    .filter(isNarratable)
    .sort((a, b) => PRIORITY.indexOf(a.kind) - PRIORITY.indexOf(b.kind))
    .map((signal) => ({ kind: signal.kind, currency: signal.currency, text: narrateSignal(signal) }))
    .filter((line) => line.text)
    .slice(0, limit)
}
