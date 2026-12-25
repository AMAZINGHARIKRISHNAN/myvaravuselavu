import { useMemo, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { useUndoableDelete } from '../../hooks/useUndoableDelete'
import { useToast } from '../../context/ToastContext'
import { formatJPY } from '../../lib/format'
import { passesWithResults } from '../../lib/passes'
import PassSheet from './PassSheet'

export default function PassCard({ passes, trips, fare, onAdd, onUpdate, onDelete }) {
  const { toast } = useToast()
  const [showSheet, setShowSheet] = useState(false)
  // Deleting a pass is a single record, so it uses the same undo toast as every
  // other single-record delete in this app. It used to be tap-the-bin-twice —
  // a third pattern, and one whose armed state never timed out, so arming it
  // and coming back minutes later meant one tap destroyed the pass with no way
  // back. The two-step survives only where a delete cascades (see Groups).
  const { pendingIds, requestDelete } = useUndoableDelete(onDelete, 'Pass')
  const rows = useMemo(
    () => passesWithResults(passes, trips, fare).filter((p) => !pendingIds.has(p.id)),
    [passes, trips, fare, pendingIds]
  )

  return (
    <div className="card p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-gray-900 dark:text-gray-100">Commuter pass</h2>
        <button
          type="button"
          onClick={() => setShowSheet(true)}
          className="min-h-9 rounded-full bg-indigo-600 px-3 text-xs font-semibold text-white transition-transform active:scale-95 touch-manipulation dark:bg-indigo-500"
        >
          + Add pass
        </button>
      </div>

      {rows.length === 0 ? (
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Bought a monthly pass? Add it here. The office still reimburses{' '}
          {formatJPY(fare)} per commuting day, so once the pass has paid for itself every extra
          day is profit — tracked automatically from the days you log.
        </p>
      ) : (
        rows.map((p) => {
          const r = p.result
          const pct = r.breakEvenDays ? Math.min(100, (r.days / r.breakEvenDays) * 100) : 0
          const earned = r.profit >= 0
          return (
            <div key={p.id} className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 truncate text-sm font-medium text-gray-800 dark:text-gray-100">
                  {p.label || 'Commuter pass'}
                  {r.expired && <span className="text-gray-400"> · ended</span>}
                </span>
                <span
                  className={`shrink-0 text-sm font-bold tabular-nums ${
                    earned
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-gray-500 dark:text-gray-400'
                  }`}
                >
                  {earned ? '+' : '−'}
                  {formatJPY(Math.abs(r.profit))}
                </span>
                <button
                  type="button"
                  onClick={() => requestDelete(p.id)}
                  aria-label={`Delete ${p.label || 'commuter pass'}`}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-gray-400 transition-transform active:scale-90 hover:text-red-500 touch-manipulation"
                >
                  <Trash2 size={14} />
                </button>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-gray-200 dark:bg-neutral-700">
                <div
                  className={`h-full rounded-full transition-all ${
                    earned ? 'bg-emerald-500' : 'bg-indigo-400'
                  }`}
                  style={{ width: `${pct}%` }}
                />
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {r.days} day{r.days === 1 ? '' : 's'} × {formatJPY(r.perDay)} ={' '}
                {formatJPY(r.claimable)} claimable vs {formatJPY(r.cost)} paid
                {p.paidFrom ? ` from ${p.paidFrom}` : ''}
                {!earned && r.breakEvenDays
                  ? ` · ${Math.max(0, r.breakEvenDays - r.days)} more to break even`
                  : ' · every further day is profit'}
              </p>

              {/* Refundable card deposit — recoverable money, with a one-tap
                  "returned the card" that restores the balance it came from. */}
              {(p.deposit || 0) > 0 && (
                <div className="flex items-center justify-between gap-2 rounded-lg bg-gray-100/70 px-2.5 py-1.5 dark:bg-neutral-800/50">
                  {p.depositRefunded ? (
                    <span className="text-[11px] text-gray-500 dark:text-gray-400">
                      🎟️ {formatJPY(p.deposit)} card deposit refunded
                    </span>
                  ) : (
                    <>
                      <span className="text-[11px] text-amber-600 dark:text-amber-400">
                        🎟️ {formatJPY(p.deposit)} deposit held
                        {p.depositPaidFrom ? ` (${p.depositPaidFrom})` : ''} — get it back on return
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          await onUpdate(p.id, { depositRefunded: true })
                          toast(`🎟️ ${formatJPY(p.deposit)} deposit refunded`)
                        }}
                        className="shrink-0 rounded-full bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white transition-transform active:scale-95 dark:bg-emerald-500"
                      >
                        Returned card
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          )
        })
      )}

      {showSheet && (
        <PassSheet
          fare={fare}
          onAdd={async (payload) => {
            await onAdd(payload)
            toast(`🎫 ${payload.label} added · ${formatJPY(payload.cost)}`)
          }}
          onClose={() => setShowSheet(false)}
        />
      )}
    </div>
  )
}
