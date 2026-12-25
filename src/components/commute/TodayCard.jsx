import { useState } from 'react'
import { formatJPY } from '../../lib/format'
import { COMMUTE_LEGS, isOtherTrip, tripDisplay } from '../../lib/commute'
import { legFare } from '../../lib/commuteMode'


export default function TodayCard({ cfg, todayTrips, onLog, onEdit, onAddOther }) {
  const [busy, setBusy] = useState(null)
  const otherToday = todayTrips.filter(isOtherTrip)
  return (
    <div className="card p-4 space-y-2.5">
      <h2 className="text-sm font-semibold text-gray-900 dark:text-gray-100">Today's trips</h2>
      <div className="grid grid-cols-2 gap-2">
        {COMMUTE_LEGS.map((leg) => {
          const logged = todayTrips.find((t) => t.leg === leg.key)
          return (
            <button
              key={leg.key}
              type="button"
              disabled={busy === leg.key}
              onClick={async () => {
                if (logged) {
                  onEdit(logged)
                  return
                }
                setBusy(leg.key)
                try {
                  await onLog(leg)
                } finally {
                  setBusy(null)
                }
              }}
              className={`rounded-xl border p-3 text-left transition-transform active:scale-[0.98] touch-manipulation ${
                logged
                  ? 'border-emerald-300 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10'
                  : 'border-gray-200 bg-gray-100/80 dark:border-transparent dark:bg-neutral-800/50'
              }`}
            >
              <p className="text-xs font-medium text-gray-600 dark:text-gray-300">
                {leg.emoji} {leg.label}
              </p>
              <p
                className={`text-sm font-bold tabular-nums ${
                  logged
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-gray-900 dark:text-gray-100'
                }`}
              >
                {logged
                  ? `✓ ${formatJPY(logged.amount)}`
                  : busy === leg.key
                    ? 'Logging…'
                    : `Tap to log · ${formatJPY(legFare(cfg, leg.key))}`}
              </p>
            </button>
          )
        })}
      </div>

      {otherToday.map((t) => {
        const d = tripDisplay(t)
        return (
          <button
            key={t.id}
            type="button"
            onClick={() => onEdit(t)}
            className="flex w-full items-center justify-between gap-2 rounded-xl border border-gray-200 bg-gray-100/80 px-3 py-2.5 text-left dark:border-transparent dark:bg-neutral-800/50"
          >
            <span className="min-w-0 truncate text-xs font-medium text-gray-700 dark:text-gray-200">
              {d.emoji} {d.label}
              <span className="font-normal text-gray-500 dark:text-gray-400">
                {' '}· {t.method || 'Pasmo'}
                {t.reimbursable && ' · 🏢 claimable'}
              </span>
            </span>
            <span className="shrink-0 text-sm font-bold tabular-nums text-gray-900 dark:text-gray-100">
              {formatJPY(t.amount)}
            </span>
          </button>
        )
      })}

      <button
        type="button"
        onClick={onAddOther}
        className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-gray-300 py-2.5 text-xs font-medium text-gray-500 transition-colors hover:border-indigo-400 hover:text-indigo-600 dark:border-neutral-700 dark:text-gray-400 dark:hover:text-indigo-400"
      >
        🧳 Other trip — mall, station, weekend, anywhere
      </button>
    </div>
  )
}
