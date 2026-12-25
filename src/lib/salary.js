// When the salary actually lands, and the payday check-in around it.
//
// Salary is paid on `salaryDate` (default the 25th). But if that day is a
// weekend or a Japanese public holiday, companies pay on the working day
// BEFORE it — so the prompt has to appear on the real credit date, which can
// be a day or two early, not on the 25th itself.
import { isWorkday } from './commute'
import { toDate } from './format'

// The real credit date for a given month: the salary date, walked backwards to
// the previous working day if it lands on a weekend or holiday.
//
// A salary date past the month's end pays on its last day: "the 31st" in
// November is 30 November, not 1 December.
export function salaryPayDate(year, monthIndex, salaryDate = 25) {
  const lastDay = new Date(year, monthIndex + 1, 0).getDate()
  const d = new Date(year, monthIndex, Math.min(salaryDate, lastDay), 12)
  while (!isWorkday(d)) d.setDate(d.getDate() - 1)
  return d
}

// The next real credit date on or after today: this month's if it has not
// passed yet, otherwise next month's.
export function nextPayDate(settings, today = new Date()) {
  const salaryDate = settings?.salaryDate || 25
  const thisMonth = salaryPayDate(today.getFullYear(), today.getMonth(), salaryDate)
  if (startOfDay(thisMonth).getTime() >= startOfDay(today).getTime()) return thisMonth
  return salaryPayDate(today.getFullYear(), today.getMonth() + 1, salaryDate)
}

const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate())

// Where this month's salary stands relative to today.
//   payDate — the holiday-adjusted credit date this month
//   monthKey — "YYYY-MM", used to remember it's been handled
//   due — today is on/after the credit date (time to ask)
export function salaryStatus(settings, today = new Date()) {
  const salaryDate = settings?.salaryDate || 25
  const payDate = salaryPayDate(today.getFullYear(), today.getMonth(), salaryDate)
  const monthKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`
  return {
    payDate,
    monthKey,
    due: startOfDay(today).getTime() >= startOfDay(payDate).getTime(),
    alreadyLogged: settings?.salaryLoggedMonth === monthKey,
  }
}

const monthKeyOf = (value) => {
  const d = toDate(value)
  return d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` : null
}

// The salary income a payslip for `period` ("YYYY-MM") belongs to.
//
// A slip already saved for the month wins. Otherwise it is the Salary logged
// from the Home salary-day card that month, which has no slip yet: linking to
// it is what stops a second salary landing on top of the first. With several
// candidates, the one nearest the slip's net is the salary (not a bonus).
//
// A bonus slip (kind 'bonus') is looked for among bonuses instead: a bonus
// paid in the salary month is a second payment, never a correction of the
// salary.
export function salaryIncomeFor(income = [], period, { net = null, kind = 'salary' } = {}) {
  if (!period) return null
  const kindOf = (r) => (r.payslip?.kind === 'bonus' ? 'bonus' : 'salary')
  const withSlip = income.find((r) => r.payslip?.period === period && kindOf(r) === kind)
  if (withSlip) return withSlip
  const source = kind === 'bonus' ? 'Work bonus' : 'Salary'
  const candidates = income.filter(
    (r) => r.source === source && !r.payslip && monthKeyOf(r.date) === period
  )
  if (!Number.isFinite(net)) return candidates[0] || null
  return candidates.reduce(
    (best, r) => (!best || Math.abs((r.amount || 0) - net) < Math.abs((best.amount || 0) - net) ? r : best),
    null
  )
}

// The writes that save a payslip, as one batch.
//
//   existing — the income it links to (salaryIncomeFor), or null
//   account  — where the net landed; '' / null books it to no account
//
// Linking keeps that record's date and note: it already says when the money
// really arrived. The amount becomes the slip's net, the figure that reached
// the bank. A slip for the current month also marks the salary as logged, so
// the Home card stops asking for it.
//
// A new bonus is booked the way Add → Bonus books one: the income, and a
// windfall linked to it so the Profit page counts it too.
export const payslipNote = (slip) => `Payslip ${slip?.kind === 'bonus' ? 'bonus ' : ''}${slip?.period}`

export function payslipSaveOps({ slip, net, gross = null, existing = null, account = null, settings = {}, today = new Date() }) {
  const [year, month] = slip.period.split('-').map(Number)
  const bonus = slip.kind === 'bonus'
  const fields = { amount: net, source: bonus ? 'Work bonus' : 'Salary', gross, net, country: 'JP', payslip: slip, account: account || null }
  const date = salaryPayDate(year, month - 1, settings?.salaryDate || 25)
  const ops = existing
    ? [{ op: 'update', name: 'income', id: existing.id, data: fields }]
    : [{ op: 'set', name: 'income', data: { ...fields, date, note: payslipNote(slip) } }]
  if (bonus && !existing) {
    ops.push({
      op: 'set',
      name: 'windfalls',
      data: (ids) => ({
        label: 'Bonus',
        kind: 'bonus',
        received: net,
        cost: 0,
        date,
        account: account || null,
        status: 'received',
        note: '',
        incomeId: ids[0],
      }),
    })
    return ops
  }
  if (bonus) return ops
  const { monthKey, alreadyLogged } = salaryStatus(settings, today)
  if (slip.period === monthKey && !alreadyLogged) {
    ops.push({ op: 'update', name: 'profile', id: 'settings', data: { salaryLoggedMonth: monthKey } })
  }
  return ops
}

// Deleting a payslip. A salary the slip itself created (note "Payslip
// YYYY-MM") goes with it, as it always did. A salary logged on its own and
// later linked stays: the money still landed, only the paperwork goes.
export function payslipDeleteOps(record, { windfalls = [] } = {}) {
  if (!record?.id) return []
  if (record.note === payslipNote(record.payslip)) {
    // The bonus windfall the slip booked goes with it.
    const linked = windfalls.filter((w) => w.incomeId === record.id).map((w) => ({ op: 'delete', name: 'windfalls', id: w.id }))
    return [{ op: 'delete', name: 'income', id: record.id }, ...linked]
  }
  return [{ op: 'update', name: 'income', id: record.id, data: { payslip: null, gross: null, net: null } }]
}
