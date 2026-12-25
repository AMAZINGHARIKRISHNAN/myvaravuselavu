// Turns what is typed into the Calculator into the engine's input. The limits
// and thresholds come from the year's rules (the `saving` section); a rule
// that is missing switches its field off rather than guessing.
import { salaryIncome } from './engine'

const whole = (v) => Math.max(0, Math.floor(Number(String(v ?? '').replace(/,/g, '')) || 0))

export const calculatorFields = (rules) => ({
  life: Boolean(rules?.saving?.lifeInsuranceCaps),
  hometown: rules?.saving?.hometownSelfPay != null,
  medical: Boolean(rules?.saving?.medicalThreshold),
})

export function calculatorInput(form, rules) {
  const saving = rules?.saving || {}
  const gross = whole(form.gross)
  const social = whole(form.social)
  const ideco = whole(form.ideco)

  // Life insurance: the deduction on the insurer's certificate, held to each
  // tax's own ceiling.
  const caps = saving.lifeInsuranceCaps?.value
  const life = caps ? whole(form.life) : 0
  const lifeIncome = caps ? Math.min(life, caps.incomeTax) : 0
  const lifeResident = caps ? Math.min(life, caps.residentTax) : 0

  // Medical costs: only the part over the threshold.
  const med = saving.medicalThreshold?.value
  const income = rules ? salaryIncome(gross, rules) : 0
  const floor = med ? Math.min(med.amount, Math.floor(income * med.incomeRate)) : 0
  const medical = med ? Math.min(med.cap ?? Infinity, Math.max(0, whole(form.medical) - floor)) : 0

  // Hometown donation: everything over the self-pay comes off resident tax
  // (the one-stop route). It is a prepayment, not a saving.
  const selfPay = saving.hometownSelfPay?.value
  const donation = selfPay != null ? whole(form.hometown) : 0
  const credit = Math.max(0, donation - (selfPay ?? 0))

  return {
    input: {
      gross,
      socialInsurance: social,
      dependents: form.kinds || [],
      otherDeductions: ideco + lifeIncome + medical,
      residentOtherDeductions: ideco + lifeResident + medical,
      residentCredit: credit,
    },
    parts: { ideco, lifeIncome, lifeResident, medical, medicalFloor: floor, donation, credit },
  }
}

// The headline figures from an estimate. Cash that left your pocket for a
// deduction (iDeCo, a donation) is shown apart: it is not take-home either.
export function calculatorResult(est, { input, parts }) {
  if (!est?.ok) return null
  const total = est.total
  return {
    incomeTax: est.incomeTax.tax,
    residentTax: est.residentTax.tax,
    total,
    rate: input.gross > 0 ? total / input.gross : 0,
    takeHome: input.gross - input.socialInsurance - total,
    lockedOrSpent: parts.ideco + parts.donation,
    creditUsed: est.residentTax.credit || 0,
    creditLost: Math.max(0, parts.credit - (est.residentTax.credit || 0)),
  }
}
