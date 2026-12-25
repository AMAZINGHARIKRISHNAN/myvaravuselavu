import { Link } from 'react-router-dom'
import { ChartPie, ClipboardCheck } from 'lucide-react'
import { formatINR, formatJPY } from '../../lib/format'
import { incomeSplit } from '../../lib/dashboardStats'
import ReactorGauge from './ReactorGauge'

// Change against last month, coloured by whether that direction is good news.
function Delta({ current, previous, goodDirection }) {
  if (!(previous > 0)) return null
  const change = (current - previous) / previous
  if (!Number.isFinite(change) || Math.round(change * 100) === 0) return null
  const up = change > 0
  const good = goodDirection === 'up' ? up : !up
  return (
    <span
      className={`mt-1 inline-block rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
        good ? 'bg-emerald-400/20 text-emerald-200' : 'bg-white/15 text-white'
      }`}
      title="Compared with last month"
    >
      {up ? '▲' : '▼'} {Math.abs(Math.round(change * 100))}%
    </span>
  )
}

// `dot` is the colour this figure has on the reactor's ring.
function Figure({ label, value, sub, delta, dot }) {
  return (
    <div className="min-w-0 rounded-xl bg-black/25 px-2.5 py-2">
      <p className="flex items-center gap-1.5 text-[11px] font-medium text-white/75">
        {dot && <i aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${dot}`} />}
        <span className="truncate">{label}</span>
      </p>
      <p className="truncate text-sm font-bold tabular-nums sm:text-base">{value}</p>
      {sub && <p className="truncate text-[10px] text-white/60">{sub}</p>}
      {delta}
    </div>
  )
}

// The month in one card: what was kept, where the income went, and what can
// still be spent today. Every figure arrives computed; this only draws it.
export default function MonthHero({
  monthLabel,
  isCurrentMonth,
  netSavings,
  savingsRate,
  income,
  expenses,
  transfers,
  inrExpenses,
  prev,
  safeToSpend,
}) {
  const split = incomeSplit({ income, expenses, transfers })

  return (
    <section
      aria-label={`${monthLabel} summary`}
      className="hero-plate relative flex min-w-0 flex-col overflow-hidden rounded-2xl p-5 text-white"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-white/75">
            {isCurrentMonth ? 'Net saved this month' : `Net saved in ${monthLabel}`}
          </p>
          <p className="mt-1 text-[clamp(1.75rem,9vw,2.5rem)] font-bold leading-tight tracking-tight tabular-nums">
            {formatJPY(Math.round(netSavings))}
          </p>
          {split?.over ? (
            <p className="mt-1 text-xs font-semibold text-indigo-200">Outgoings are above income</p>
          ) : (
            !split && (
              <p className="mt-1 text-xs text-white/75">
                {isCurrentMonth
                  ? "Log this month's salary to see how much of it you are keeping."
                  : 'No income was logged for this month.'}
              </p>
            )
          )}
        </div>
        <ReactorGauge split={split} rate={savingsRate} />
      </div>

      <div className="relative mt-4 grid grid-cols-3 gap-2">
        <Figure
          label="Income"
          value={formatJPY(income)}
          delta={<Delta current={income} previous={prev.income} goodDirection="up" />}
        />
        <Figure
          label="Spent"
          dot="bg-[#ffb3b8]"
          value={formatJPY(expenses)}
          sub={inrExpenses > 0 ? `+ ${formatINR(inrExpenses)}` : null}
          delta={<Delta current={expenses} previous={prev.expenses} goodDirection="down" />}
        />
        <Figure
          label="Sent home"
          dot="bg-indigo-300"
          value={formatJPY(transfers)}
          delta={<Delta current={transfers} previous={prev.transfers} goodDirection="down" />}
        />
      </div>

      {safeToSpend && (
        <p
          className={`relative mt-3 rounded-xl px-3 py-2.5 text-xs ${
            safeToSpend.available >= 0 ? 'bg-black/25 text-white/85' : 'bg-black/40 text-white'
          }`}
        >
          {safeToSpend.available >= 0 ? (
            <>
              Safe to spend{' '}
              <span className="text-sm font-bold tabular-nums text-indigo-300">
                {formatJPY(Math.round(safeToSpend.perDay))}
              </span>{' '}
              a day · {safeToSpend.daysLeft} day{safeToSpend.daysLeft === 1 ? '' : 's'} left
            </>
          ) : (
            <>
              Over plan by{' '}
              <span className="font-bold tabular-nums">{formatJPY(Math.abs(Math.round(safeToSpend.available)))}</span>{' '}
              — ease up to protect your savings target
            </>
          )}
        </p>
      )}

      <div className="relative mt-3 grid grid-cols-2 gap-2">
        <Link
          to="/charts"
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-indigo-300/30 px-3 text-xs font-semibold text-indigo-100 transition-colors hover:bg-white/10 active:scale-95 touch-manipulation"
        >
          <ChartPie size={14} aria-hidden="true" /> Reports
        </Link>
        <Link
          to="/review"
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-indigo-300/30 px-3 text-xs font-semibold text-indigo-100 transition-colors hover:bg-white/10 active:scale-95 touch-manipulation"
        >
          <ClipboardCheck size={14} aria-hidden="true" /> Month review
        </Link>
      </div>
    </section>
  )
}
