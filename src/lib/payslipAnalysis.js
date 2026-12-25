// What actually happened to the money, month by month.
//
// The payslip says what landed. The transfers say what went home, and at what
// rate. Neither is interesting alone — together they answer the question this
// app exists for: of what I earned, how much reached my family, what did the
// exchange rate cost me, and what did I keep.
//
// One rule throughout: the figure that matters is NET, not gross. This
// employer's slip carries a ¥150,000 in-kind benefit that is added to gross
// and deducted straight back, so gross reads ¥650,000 while ¥440,000 reaches
// the bank. Measuring "how much did I send home" against gross would quietly
// understate it by a third.
import { toDate } from './format'
import { countryOf, transferKind, HOME_COUNTRY } from './money'
import { englishFor, lineKey } from './payslipTerms'

// Period key ("2025-10") for any dated record.
const periodOf = (value) => {
  const d = toDate(value)
  if (!d) return null
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

// Net pay from a slip, whichever shape it is in.
//
// 差引支給額 is the authority; 現金支給額 is the same figure on slips that
// print both. Falling back to gross − deductions covers a slip whose net line
// was never read, and returning null is honest when even that is impossible —
// an assumed net would silently corrupt every ratio below it.
export function netOf(slip) {
  const t = slip?.totals
  if (t) {
    if (Number.isFinite(t.net)) return t.net
    if (Number.isFinite(t.cash)) return t.cash
    if (Number.isFinite(t.bank)) return t.bank
    if (Number.isFinite(t.gross) && Number.isFinite(t.deductions)) return t.gross - t.deductions
    return null
  }
  // The earlier fixed-key shape, so slips saved before this rework still count.
  if (Number.isFinite(slip?.net)) return slip.net
  if (Number.isFinite(slip?.gross)) return slip.gross
  return null
}

export function grossOf(slip) {
  if (Number.isFinite(slip?.totals?.gross)) return slip.totals.gross
  if (Number.isFinite(slip?.gross)) return slip.gross
  return null
}

// The sum of a slip's deduction lines, for the "where did it go" breakdown.
const deductionLines = (slip) =>
  Array.isArray(slip?.deductions)
    ? slip.deductions
    : // Old shape: a flat map of fixed keys.
      Object.entries(slip?.deductions || {})
        .filter(([, v]) => Number.isFinite(v) && v > 0)
        .map(([k, v]) => ({ ja: k, en: k, amount: v }))

// ---- The join ---------------------------------------------------------------

// One row per month that has a payslip, a transfer, spending, or any of them.
//
//   net       what reached the account
//   sent      yen that left for India that month (the fee is inside amountSent)
//   received  rupees that actually arrived
//   rate      the rate you EFFECTIVELY got — received ÷ sent, so fees are in it
//   spent     yen spent here, on everything else
//   left      net − sent − spent, i.e. what the month actually added
//
// `rate` is deliberately not the average of the quoted rates: a transfer with a
// fee attached is a worse deal than its headline rate, and dividing the totals
// is the only figure that reflects what your family actually received.
//
// `spent` counts YEN expenses only. Rupee spending is real but it is other
// money, and adding it to a yen total is the one mistake this app is built not
// to make. Transfers are not expenses here either — they are their own column,
// so nothing is counted on both sides.
//
// Only money that left the yen side counts as sent. A move between two of your
// own yen accounts, or one starting from a rupee account, is not a remittance —
// `accounts` (settings.accounts) is what tells them apart.
export function monthlyPayAndSend({ slips = [], transfers = [], expenses = [], accounts = [] } = {}) {
  const months = new Map()

  const row = (period) => {
    if (!months.has(period)) {
      months.set(period, {
        period,
        net: null,
        gross: null,
        sent: 0,
        received: 0,
        fees: 0,
        transferCount: 0,
        spent: 0,
      })
    }
    return months.get(period)
  }

  // A bonus slip in the same month as the salary is more money that landed,
  // so the two are added, never one written over the other.
  const add = (a, b) => (Number.isFinite(b) ? (a ?? 0) + b : a)
  for (const slip of slips) {
    if (!slip?.period) continue
    const r = row(slip.period)
    r.net = add(r.net, netOf(slip))
    r.gross = add(r.gross, grossOf(slip))
  }

  for (const t of transfers) {
    // Only yen leaving Japan for India. transferKind also reads the from/to
    // countries newer transfers store, which a renamed account cannot break.
    if (transferKind(t, accounts) !== 'sent') continue
    const period = periodOf(t.date)
    if (!period) continue
    const r = row(period)
    r.sent += t.amountSent || 0
    r.received += t.amountReceived || 0
    r.fees += t.fee || 0
    r.transferCount += 1
  }

  for (const e of expenses) {
    if (countryOf(e) !== HOME_COUNTRY) continue
    const period = periodOf(e.date)
    if (!period) continue
    row(period).spent += e.amount || 0
  }

  return [...months.values()]
    .map((r) => ({
      ...r,
      // Only meaningful once money actually moved.
      rate: r.sent > 0 && r.received > 0 ? r.received / r.sent : null,
      kept: Number.isFinite(r.net) ? r.net - r.sent : null,
      left: Number.isFinite(r.net) ? r.net - r.sent - r.spent : null,
      sentPct: Number.isFinite(r.net) && r.net > 0 ? r.sent / r.net : null,
      spentPct: Number.isFinite(r.net) && r.net > 0 ? r.spent / r.net : null,
    }))
    .sort((a, b) => a.period.localeCompare(b.period))
}

// ---- Across the whole history ----------------------------------------------

// Headline figures plus the two months worth knowing about: the best rate you
// got and the worst. Timing a remittance is the one lever available here, and
// the gap between those two is what it is worth.
export function sendingSummary(rows = []) {
  const withRate = rows.filter((r) => r.rate)
  const totalSent = rows.reduce((s, r) => s + r.sent, 0)
  const totalReceived = rows.reduce((s, r) => s + r.received, 0)
  const totalFees = rows.reduce((s, r) => s + r.fees, 0)
  const paid = rows.filter((r) => Number.isFinite(r.net))
  const totalNet = paid.reduce((s, r) => s + r.net, 0)

  const totalSpent = rows.reduce((s, r) => s + r.spent, 0)

  const best = withRate.reduce((a, b) => (!a || b.rate > a.rate ? b : a), null)
  const worst = withRate.reduce((a, b) => (!a || b.rate < a.rate ? b : a), null)
  const avgRate = totalSent > 0 && totalReceived > 0 ? totalReceived / totalSent : null

  return {
    months: rows.length,
    monthsPaid: paid.length,
    totalNet,
    totalSent,
    totalReceived,
    totalFees,
    totalSpent,
    // What the whole period actually added up to: earned, minus what went
    // home, minus what was spent here. Negative means the months cost more
    // than they paid — which is worth seeing plainly rather than hidden.
    totalLeft: totalNet - totalSent - totalSpent,
    totalKept: totalNet - totalSent,
    keptPct: totalNet > 0 ? (totalNet - totalSent) / totalNet : null,
    sentPct: totalNet > 0 ? totalSent / totalNet : null,
    spentPct: totalNet > 0 ? totalSpent / totalNet : null,
    leftPct: totalNet > 0 ? (totalNet - totalSent - totalSpent) / totalNet : null,
    avgRate,
    best,
    worst,
    // What the same yen would have fetched at your best rate rather than your
    // average — the cost of timing, in rupees, stated plainly.
    rupeesLostToTiming:
      best && avgRate && totalSent > 0 ? Math.round(totalSent * (best.rate - avgRate)) : 0,
  }
}

// ---- Month-on-month movement ------------------------------------------------

// Every deduction line across two slips, paired, so a change of rate is
// visible even when the line is one this app has never heard of.
export function compareSlips(current, previous) {
  const key = (l) => lineKey(l.ja)
  const prev = new Map(deductionLines(previous).map((l) => [key(l), l.amount]))
  const seen = new Set()

  const rows = deductionLines(current).map((l) => {
    seen.add(key(l))
    const was = prev.get(key(l))
    return {
      ja: l.ja,
      en: l.en || '',
      amount: l.amount,
      was: was ?? null,
      delta: Number.isFinite(was) ? l.amount - was : null,
      isNew: !Number.isFinite(was),
    }
  })

  // A line that vanished is as informative as one that appeared.
  for (const l of deductionLines(previous)) {
    if (seen.has(key(l))) continue
    seen.add(key(l))
    rows.push({ ja: l.ja, en: l.en || englishFor(l.ja) || '', amount: 0, was: l.amount, delta: -l.amount, stopped: true })
  }

  return rows.sort((a, b) => Math.abs(b.delta ?? 0) - Math.abs(a.delta ?? 0))
}

// ---- Steps ------------------------------------------------------------------

// A deduction that jumps and STAYS jumped — a new rate, not a one-off.
//
// This is what catches the June resident-tax rise (住民税, which starts the
// June after your first full tax year and is the single most surprising line
// on a Japanese payslip) and the September social-insurance re-grade (社会保険
// 定時決定), without knowing anything about the tax calendar. A step is simply
// a big change that the following months keep.
//
// Ported from the fixed-key schema this app used to store. There the deduction
// lines were six known keys; now they are whatever the slip prints, so a step
// is tracked per JAPANESE LABEL — the same key compareSlips uses, because it is
// the only thing guaranteed to be on the page. A label absent from a slip reads
// as zero: a deduction line that is not printed is one that was not taken.
export function detectDeductionSteps(list = [], { minRatio = 0.2, minYen = 1000 } = {}) {
  // Salary slips only: a bonus slip's deductions are a different calculation
  // on a different sum, and next to a salary month every line would look like
  // it jumped.
  const slips = [...list]
    .filter((s) => s?.period && s.kind !== 'bonus')
    .sort((a, b) => String(a.period).localeCompare(String(b.period)))
  if (slips.length < 2) return []

  // Every deduction label that has ever appeared, and its English name if the
  // slip carried one.
  const labels = new Map()
  const amounts = slips.map((slip) => {
    const map = new Map()
    for (const line of deductionLines(slip)) {
      if (!line?.ja) continue
      const k = lineKey(line.ja)
      if (!labels.has(k)) labels.set(k, { ja: line.ja, en: line.en || englishFor(line.ja) || '' })
      else if (!labels.get(k).en && line.en) labels.get(k).en = line.en
      map.set(k, (map.get(k) || 0) + (line.amount || 0))
    }
    return map
  })

  const steps = []
  for (const [k, { ja, en }] of labels) {
    const at = (i) => amounts[i].get(k) ?? 0

    for (let i = 1; i < slips.length; i++) {
      const after = at(i)

      // What the line was BEFORE — which is not always last month.
      //
      // A one-off correction sits between two ordinary months, and comparing
      // against it describes the wrong thing entirely: a ¥10,000 line with a
      // ¥40,000 correction in July that then settles at ¥12,000 is a ¥2,000
      // rise, not a ¥28,000 fall. The original compared with last month
      // regardless and reported exactly that fall, annualised to −¥336,000.
      //
      // So a month that differs from BOTH its neighbours is treated as the
      // one-off it is, and the comparison reaches past it.
      const prev = at(i - 1)
      const isolated =
        i >= 2 && Math.abs(prev - at(i - 2)) >= minYen && Math.abs(prev - after) >= minYen
      const before = isolated ? at(i - 2) : prev

      const change = after - before
      if (Math.abs(change) < minYen) continue
      if (before > 0 && Math.abs(change) / before < minRatio) continue

      // A return to where the line sat before the previous change is a spike
      // ending, not a new rate. Without this, a one-off in May is reported
      // twice: once going up, once coming back down.
      if (!isolated && i >= 2 && Math.abs(after - at(i - 2)) <= minYen) continue

      // It only counts as a step if it holds. With no later month to check,
      // report it as provisional rather than silently dropping it.
      const following = slips.slice(i + 1)
      const held =
        following.length === 0 ||
        following.every((_, k) => Math.abs(at(i + 1 + k) - after) <= Math.abs(change) / 2)
      if (!held) continue

      steps.push({
        ja,
        en,
        period: slips[i].period,
        from: before,
        to: after,
        change,
        // What it costs across a year at the new rate.
        annualImpact: change * 12,
        provisional: following.length === 0,
      })
    }
  }

  return steps.sort((a, b) => Math.abs(b.change) - Math.abs(a.change))
}
