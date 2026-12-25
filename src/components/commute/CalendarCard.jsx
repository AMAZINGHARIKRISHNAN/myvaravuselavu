import { useEffect, useMemo, useState } from 'react'
import { useMonthView } from '../../hooks/useMonthView'
import { formatJPY } from '../../lib/format'
import { dateKey, isJpHoliday, sumTrips } from '../../lib/commute'
import { commutePerDay } from '../../lib/commuteMode'


export default function CalendarCard({ cfg, trips, pendingClaimIds, approvedClaimIds, todayKey, onOpenDay, onLogDays, onLogFailed }) {
  const { range, selectMonth, resetMonth } = useMonthView()
  const month = range.start
  const [marked, setMarked] = useState(() => new Set())
  const [saving, setSaving] = useState(false)

  // Paging the calendar drops the selection. The confirm bar can only ever
  // show a count for days you can actually see, so carrying marks into a month
  // you have navigated away from meant tapping OK logged days you had lost
  // sight of — and enough of them to overflow a single commit.
  const goToMonth = (next) => {
    selectMonth(dateKey(next).slice(0, 7))
    setMarked(new Set())
  }

  useEffect(() => setMarked(new Set()), [range.key])

  const byDay = useMemo(() => {
    const map = new Map()
    for (const t of trips) {
      const k = t.dateKey
      if (!map.has(k)) map.set(k, [])
      map.get(k).push(t)
    }
    return map
  }, [trips])

  const first = new Date(month.getFullYear(), month.getMonth(), 1, 12)
  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
  const cells = []
  for (let i = 0; i < first.getDay(); i++) cells.push(null) // leading blanks (week starts Sunday)
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push(new Date(month.getFullYear(), month.getMonth(), d, 12))
  }

  const monthLabel = month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })

  return (
    <div className="card p-4 space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-gray-900 dark:text-gray-100">Commute calendar</h2>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => goToMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}
            aria-label="Previous month"
            className="flex tap-target h-8 w-8 items-center justify-center rounded-full text-gray-500 transition-all hover:text-gray-900 active:scale-90 touch-manipulation dark:text-gray-400 dark:hover:text-gray-100"
          >
            ‹
          </button>
          <span className="min-w-28 text-center text-xs font-medium text-gray-600 dark:text-gray-300">
            {monthLabel}
          </span>
          <button
            type="button"
            onClick={() => goToMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}
            aria-label="Next month"
            className="flex tap-target h-8 w-8 items-center justify-center rounded-full text-gray-500 transition-all hover:text-gray-900 active:scale-90 touch-manipulation dark:text-gray-400 dark:hover:text-gray-100"
          >
            ›
          </button>
        </div>
      </div>

      <button type="button" className="btn-ghost min-h-11 px-3 text-xs" onClick={() => {
        resetMonth()
        setMarked(new Set())
      }}>This month</button>

      <div className="grid grid-cols-7 gap-1 text-center">
        {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
          <span key={i} className="text-[10px] font-medium text-gray-400 dark:text-gray-500">
            {d}
          </span>
        ))}
        {cells.map((day, i) => {
          if (!day) return <span key={`blank-${i}`} />
          const k = dateKey(day)
          const dayTrips = byDay.get(k) || []
          const logged = dayTrips.length > 0
          const allApproved =
            logged && dayTrips.every((t) => t.claimId && approvedClaimIds.has(t.claimId))
          const anyClaimed = logged && dayTrips.some((t) => t.claimId && pendingClaimIds.has(t.claimId))
          const isToday = k === todayKey
          const isFuture = k > todayKey
          const isMarked = marked.has(k)
          const holiday = isJpHoliday(day)
          return (
            <button
              key={k}
              type="button"
              disabled={isFuture || saving}
              onClick={() => {
                if (logged) {
                  onOpenDay(k)
                  return
                }
                // Empty day: toggle the mark; nothing is written until OK.
                setMarked((prev) => {
                  const next = new Set(prev)
                  if (next.has(k)) next.delete(k)
                  else next.add(k)
                  return next
                })
              }}
              className={`flex aspect-square flex-col items-center justify-center rounded-lg text-[11px] leading-tight transition-transform active:scale-90 touch-manipulation ${
                isFuture
                  ? 'text-gray-300 dark:text-neutral-700'
                  : allApproved
                    ? 'bg-emerald-100 font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400'
                    : anyClaimed
                      ? 'bg-amber-100 font-semibold text-amber-700 dark:bg-amber-500/15 dark:text-amber-400'
                      : logged
                        ? 'bg-indigo-100 font-semibold text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300'
                        : isMarked
                          ? 'bg-indigo-600 font-semibold text-white dark:bg-indigo-500'
                          : holiday
                            ? 'text-rose-400 hover:bg-gray-100 dark:text-rose-400/80 dark:hover:bg-neutral-800'
                            : 'text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-neutral-800'
              } ${isToday ? 'ring-1 ring-indigo-500 dark:ring-indigo-400' : ''}`}
            >
              <span>{day.getDate()}</span>
              {logged ? (
                <span className="text-[8px] tabular-nums opacity-80">{sumTrips(dayTrips)}</span>
              ) : isMarked ? (
                <span className="text-[8px] tabular-nums opacity-90">{commutePerDay(cfg)}</span>
              ) : null}
            </button>
          )
        })}
      </div>

      {/* Confirm bar: appears once days are marked — one OK logs them all */}
      {marked.size > 0 && (
        <div className="grid grid-cols-[auto_1fr] gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={() => setMarked(new Set())}
            className="btn-ghost px-4 py-2.5 text-xs"
          >
            Clear
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={async () => {
              setSaving(true)
              try {
                await onLogDays([...marked].sort())
                setMarked(new Set())
              } catch {
                // Without this the promise rejected into nothing: the button
                // simply re-enabled itself and the days silently never logged.
                onLogFailed()
              } finally {
                setSaving(false)
              }
            }}
            className="btn-primary py-2.5 text-xs"
          >
            {saving
              ? 'Logging…'
              : `OK — mark ${marked.size} day${marked.size === 1 ? '' : 's'} as commute · ${formatJPY(
                  marked.size * commutePerDay(cfg)
                )}`}
          </button>
        </div>
      )}

      <p className="text-[10px] text-gray-400 dark:text-gray-500">
        Tap empty days to select them, then OK · tap a colored day to open & edit it ·{' '}
        <span className="text-indigo-500 dark:text-indigo-400">■ logged</span>{' '}
        <span className="text-amber-500 dark:text-amber-400">■ claimed</span>{' '}
        <span className="text-emerald-500 dark:text-emerald-400">■ reimbursed</span>{' '}
        <span className="text-rose-400">■ holiday</span>
      </p>
    </div>
  )
}
