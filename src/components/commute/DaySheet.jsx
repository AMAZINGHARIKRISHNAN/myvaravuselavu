import { useState } from 'react'
import { Pencil, Trash2 } from 'lucide-react'
import { formatJPY } from '../../lib/format'
import { COMMUTE_LEGS, isOtherTrip, tripDisplay } from '../../lib/commute'
import { legFare } from '../../lib/commuteMode'
import BottomSheet from '../ui/BottomSheet'


export default function DaySheet({ dayKey, cfg, trips, pendingClaimIds, approvedClaimIds, onLogLeg, onAddOther, onEditTrip, onDeleteTrip, onClose }) {
  const [y, m, d] = dayKey.split('-').map(Number)
  const day = new Date(y, m - 1, d, 12)
  const [busy, setBusy] = useState(null)
  const otherTrips = trips.filter(isOtherTrip)

  return (
    <BottomSheet onClose={onClose} title={day.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}>
      <div className="space-y-2">
        {COMMUTE_LEGS.map((leg) => {
          const trip = trips.find((t) => t.leg === leg.key)
          if (!trip) {
            return (
              <button
                key={leg.key}
                type="button"
                disabled={busy === leg.key}
                onClick={async () => {
                  setBusy(leg.key)
                  try {
                    await onLogLeg(leg, day)
                  } finally {
                    setBusy(null)
                  }
                }}
                className="flex w-full items-center justify-between rounded-xl border border-dashed border-gray-300 px-3 py-3 text-left text-sm text-gray-500 transition-colors hover:border-indigo-400 hover:text-indigo-600 dark:border-neutral-700 dark:text-gray-400 dark:hover:text-indigo-400"
              >
                <span>
                  {leg.emoji} {leg.label}
                </span>
                <span className="text-xs font-semibold">
                  {busy === leg.key ? 'Logging…' : `+ Log ${formatJPY(legFare(cfg, leg.key))}`}
                </span>
              </button>
            )
          }
          const status = !trip.claimId
            ? { label: 'to claim', cls: 'text-amber-600 dark:text-amber-400' }
            : pendingClaimIds.has(trip.claimId)
              ? { label: '⏳ in a claim', cls: 'text-gray-500 dark:text-gray-400' }
              : approvedClaimIds.has(trip.claimId)
                ? { label: '✓ reimbursed', cls: 'text-emerald-600 dark:text-emerald-400' }
                : { label: '', cls: '' }
          return (
            <div
              key={leg.key}
              className="flex items-center gap-2 rounded-xl border border-gray-200 bg-gray-100/80 px-3 py-2.5 dark:border-transparent dark:bg-neutral-800/50"
            >
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-gray-800 dark:text-gray-100">
                  {leg.emoji} {leg.label}
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                  {trip.method || 'Pasmo'}
                  {trip.note && ` · ${trip.note}`}
                  {status.label && <span className={`font-medium ${status.cls}`}> · {status.label}</span>}
                </p>
              </div>
              <span className="shrink-0 text-sm font-bold tabular-nums text-gray-900 dark:text-gray-100">
                {formatJPY(trip.amount)}
              </span>
              <div className="flex shrink-0 gap-0.5">
                <button
                  type="button"
                  onClick={() => onEditTrip(trip)}
                  aria-label={`Edit ${leg.label}`}
                  className="flex h-11 w-11 items-center justify-center rounded-full text-gray-400 transition-all hover:text-indigo-600 active:scale-90 touch-manipulation dark:text-gray-500 dark:hover:text-indigo-400"
                >
                  <Pencil size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteTrip(trip)}
                  aria-label={`Delete ${leg.label}`}
                  className="flex h-11 w-11 items-center justify-center rounded-full text-gray-400 transition-all hover:text-red-500 active:scale-90 touch-manipulation dark:text-gray-500 dark:hover:text-red-400"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          )
        })}

        {otherTrips.map((t) => {
          const disp = tripDisplay(t)
          const status = !t.reimbursable
            ? null
            : !t.claimId
              ? { label: '🏢 to claim', cls: 'text-amber-600 dark:text-amber-400' }
              : pendingClaimIds.has(t.claimId)
                ? { label: '⏳ in a claim', cls: 'text-gray-500 dark:text-gray-400' }
                : approvedClaimIds.has(t.claimId)
                  ? { label: '✓ reimbursed', cls: 'text-emerald-600 dark:text-emerald-400' }
                  : null
          return (
            <div
              key={t.id}
              className="flex items-center gap-2 rounded-xl border border-gray-200 bg-gray-100/80 px-3 py-2.5 dark:border-transparent dark:bg-neutral-800/50"
            >
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-gray-800 dark:text-gray-100 truncate">
                  {disp.emoji} {disp.label}
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                  {t.method || 'Pasmo'}
                  {t.note && ` · ${t.note}`}
                  {status && <span className={`font-medium ${status.cls}`}> · {status.label}</span>}
                </p>
              </div>
              <span className="shrink-0 text-sm font-bold tabular-nums text-gray-900 dark:text-gray-100">
                {formatJPY(t.amount)}
              </span>
              <div className="flex shrink-0 gap-0.5">
                <button
                  type="button"
                  onClick={() => onEditTrip(t)}
                  aria-label={`Edit ${disp.label}`}
                  className="flex h-11 w-11 items-center justify-center rounded-full text-gray-400 transition-all hover:text-indigo-600 active:scale-90 touch-manipulation dark:text-gray-500 dark:hover:text-indigo-400"
                >
                  <Pencil size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteTrip(t)}
                  aria-label={`Delete ${disp.label}`}
                  className="flex h-11 w-11 items-center justify-center rounded-full text-gray-400 transition-all hover:text-red-500 active:scale-90 touch-manipulation dark:text-gray-500 dark:hover:text-red-400"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          )
        })}

        <button
          type="button"
          onClick={() => onAddOther(day)}
          className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-gray-300 py-2.5 text-xs font-medium text-gray-500 transition-colors hover:border-indigo-400 hover:text-indigo-600 dark:border-neutral-700 dark:text-gray-400 dark:hover:text-indigo-400"
        >
          🧳 Add another trip this day
        </button>
      </div>
      <p className="text-[11px] text-gray-400 dark:text-gray-500">
        Deleting a trip also removes it from your main expense history. Days off? Just delete both
        legs and the day goes back to empty.
      </p>
    </BottomSheet>
  )
}
