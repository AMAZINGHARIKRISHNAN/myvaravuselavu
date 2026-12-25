import { format } from 'date-fns'
import { Activity, Gauge, Receipt, Store, TrendingDown, TrendingUp } from 'lucide-react'
import { formatJPY, toDate } from '../../lib/format'

function Tile({ label, value }) {
  return (
    <div className="min-w-0 rounded-xl bg-gray-100/80 px-3 py-2.5 dark:bg-white/[0.04]">
      <p className="truncate text-[11px] font-medium text-gray-500 dark:text-gray-400">{label}</p>
      <p className="truncate text-base font-bold tabular-nums text-gray-900 dark:text-gray-100">{value}</p>
    </div>
  )
}

function Line({ Icon, tone = 'text-indigo-300', children }) {
  return (
    <li className="flex items-start gap-2.5 text-xs text-gray-600 dark:text-gray-300">
      <Icon size={14} className={`mt-px shrink-0 ${tone}`} aria-hidden="true" />
      <span className="min-w-0">{children}</span>
    </li>
  )
}

// One bar per day of the month, so a heavy day or a quiet week is visible at a
// glance. Days still to come are drawn as faint stubs rather than left out.
function DailyBars({ byDay, peak, monthLabel }) {
  const max = Math.max(peak?.value || 0, 1)
  const summary = peak
    ? `Daily spending in ${monthLabel}. Highest: ${formatJPY(peak.value)} on day ${peak.day}.`
    : `No spending logged in ${monthLabel} yet.`

  return (
    <div>
      <div className="flex h-20 items-end gap-[2px]" role="img" aria-label={summary}>
        {byDay.map((d) => (
          <div
            key={d.day}
            title={d.future ? undefined : `${d.day}: ${formatJPY(d.value)}`}
            className={`min-w-0 flex-1 origin-bottom rounded-t-sm animate-[bar-rise_0.5s_ease-out] ${
              d.future
                ? 'bg-gray-200 dark:bg-white/[0.04]'
                : d.today
                  ? 'bg-indigo-500 dark:bg-indigo-400'
                  : d.value > 0
                    ? 'bg-indigo-300 dark:bg-indigo-500/50'
                    : 'bg-gray-200 dark:bg-white/[0.06]'
            }`}
            style={{ height: d.value > 0 ? `${Math.max(6, (d.value / max) * 100)}%` : '3px' }}
          />
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[10px] tabular-nums text-gray-400 dark:text-gray-500" aria-hidden="true">
        <span>1</span>
        <span>8</span>
        <span>15</span>
        <span>22</span>
        <span>{byDay.length}</span>
      </div>
    </div>
  )
}

// The month's spending: today, the daily pace, how it compares with last month
// and where it is heading. Yen only; the figures come from spendingStats().
export default function SpendingCard({ stats, isCurrentMonth, monthLabel, prevLabel }) {
  const { vsLastMonth, biggest, topStore } = stats
  const biggestDate = biggest ? toDate(biggest.date) : null

  return (
    <section className="card space-y-4 p-4" aria-labelledby="spending-heading">
      <div className="flex items-center justify-between gap-2">
        <h2 id="spending-heading" className="flex items-center gap-2.5 text-sm font-semibold text-gray-900 dark:text-gray-100">
          <span className="icon-tile h-7 w-7">
            <Activity size={14} aria-hidden="true" />
          </span>
          Spending
        </h2>
        <span className="text-xs text-gray-500 dark:text-gray-400">{monthLabel}</span>
      </div>

      <div className="grid grid-cols-3 gap-2">
        {isCurrentMonth ? (
          <Tile label="Today" value={formatJPY(stats.spentToday)} />
        ) : (
          <Tile label="Total" value={formatJPY(stats.total)} />
        )}
        <Tile label="Daily average" value={formatJPY(Math.round(stats.dailyAverage))} />
        <Tile label="Entries" value={stats.count.toLocaleString()} />
      </div>

      <DailyBars byDay={stats.byDay} peak={stats.peak} monthLabel={monthLabel} />

      <ul className="space-y-2 border-t border-gray-200 pt-3 dark:border-white/5">
        {vsLastMonth !== null && (
          <Line
            Icon={vsLastMonth <= 0 ? TrendingDown : TrendingUp}
            tone={vsLastMonth <= 0 ? 'text-emerald-400' : 'text-rose-400'}
          >
            <span className={`font-semibold tabular-nums ${vsLastMonth <= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
              {formatJPY(Math.abs(Math.round(vsLastMonth)))} {vsLastMonth <= 0 ? 'less' : 'more'}
            </span>{' '}
            {isCurrentMonth ? `than ${prevLabel} at this point` : `than ${prevLabel}`}
            {' '}({formatJPY(Math.round(stats.prevSamePoint))})
          </Line>
        )}
        {stats.projected !== null && (
          <Line Icon={Gauge}>
            On pace for <span className="font-semibold tabular-nums text-gray-900 dark:text-gray-100">{formatJPY(Math.round(stats.projected))}</span> by month end
          </Line>
        )}
        {biggest && (
          <Line Icon={Receipt}>
            Biggest: <span className="font-semibold tabular-nums text-gray-900 dark:text-gray-100">{formatJPY(biggest.amount)}</span>
            {' · '}
            {biggest.store || biggest.category || 'Other'}
            {biggestDate && !Number.isNaN(biggestDate.getTime()) && ` · ${format(biggestDate, 'd MMM')}`}
          </Line>
        )}
        {topStore && (
          <Line Icon={Store}>
            Most visited: <span className="font-semibold text-gray-900 dark:text-gray-100">{topStore.name}</span>
            {' · '}
            <span className="tabular-nums">{formatJPY(topStore.total)}</span> over {topStore.count} visits
          </Line>
        )}
        {stats.count === 0 && (
          <Line Icon={Activity}>Nothing spent {isCurrentMonth ? 'yet this month' : 'in this month'}.</Line>
        )}
      </ul>
    </section>
  )
}
