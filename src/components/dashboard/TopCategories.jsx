import { Link } from 'react-router-dom'
import { ChevronRight, ChartPie } from 'lucide-react'
import { CATEGORY_ICONS } from '../../lib/constants'
import { formatJPY } from '../../lib/format'

// Where the month's yen went, biggest first, each with its share and how it
// moved against last month. Figures come from categoryBreakdown().
export default function TopCategories({ breakdown }) {
  const { rows, others, total } = breakdown
  if (rows.length === 0) return null

  return (
    <section className="card space-y-3 p-4" aria-labelledby="categories-heading">
      <div className="flex items-center justify-between gap-2">
        <h2 id="categories-heading" className="flex items-center gap-2.5 text-sm font-semibold text-gray-900 dark:text-gray-100">
          <span className="icon-tile h-7 w-7">
            <ChartPie size={14} aria-hidden="true" />
          </span>
          Where it went
        </h2>
        <Link
          to="/charts"
          className="flex min-h-11 items-center gap-0.5 px-1 text-xs font-medium text-indigo-600 dark:text-indigo-400"
        >
          All charts <ChevronRight size={14} aria-hidden="true" />
        </Link>
      </div>

      <ul className="space-y-3">
        {rows.map((r) => (
          <li key={r.category}>
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="flex min-w-0 items-center gap-2 text-gray-800 dark:text-gray-200">
                <span aria-hidden="true">{CATEGORY_ICONS[r.category] || '📌'}</span>
                <span className="truncate font-medium">{r.category}</span>
                <span className="shrink-0 text-[11px] tabular-nums text-gray-400 dark:text-gray-500">
                  {Math.round(r.share * 100)}%
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-2">
                {r.change !== null && Math.round(r.change * 100) !== 0 && (
                  <span
                    className={`text-[10px] font-semibold tabular-nums ${
                      r.change > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                    title="Compared with last month"
                  >
                    {r.change > 0 ? '▲' : '▼'} {Math.abs(Math.round(r.change * 100))}%
                  </span>
                )}
                <span className="font-semibold tabular-nums text-gray-900 dark:text-gray-100">{formatJPY(r.amount)}</span>
              </span>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-gray-100 dark:bg-neutral-800">
              <div
                className="h-full rounded-full bg-indigo-500 animate-[progress-fill_0.7s_ease-out] dark:bg-indigo-400"
                style={{ width: `${Math.max(2, r.share * 100)}%` }}
              />
            </div>
          </li>
        ))}
      </ul>

      {others && (
        <p className="text-[11px] text-gray-500 dark:text-gray-400">
          + {others.count} more categor{others.count === 1 ? 'y' : 'ies'} · {formatJPY(others.amount)} of{' '}
          {formatJPY(total)}
        </p>
      )}
    </section>
  )
}
