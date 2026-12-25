import { useState } from 'react'
import { History, Trash2 } from 'lucide-react'
import { formatJPY, toDate } from '../../lib/format'
import CollapsibleSection from '../ui/CollapsibleSection'
import Skeleton from '../ui/Skeleton'
import RechargeSheet from './RechargeSheet'

export default function PasmoCard({ balance, fare, loading, recharges, onAdd, onDelete }) {
  const [showRecharge, setShowRecharge] = useState(false)
  const tripsLeft = fare > 0 ? Math.max(0, Math.floor(balance / fare)) : 0
  const low = balance < fare * 2 // less than one full day left

  const recent = [...recharges]
    .sort((a, b) => (toDate(b.date)?.getTime() || 0) - (toDate(a.date)?.getTime() || 0))
    .slice(0, 8)

  return (
    <div className="card p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-gray-900 dark:text-gray-100">Pasmo balance</h2>
          {loading ? (
            <Skeleton className="mt-1 h-6 w-24" />
          ) : (
            <p
              className={`text-xl font-bold tabular-nums ${
                balance < 0
                  ? 'text-red-500 dark:text-red-400'
                  : low
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-gray-900 dark:text-gray-100'
              }`}
            >
              {formatJPY(balance)}
            </p>
          )}
          <p className="text-[11px] text-gray-500 dark:text-gray-400">
            {balance < 0
              ? 'Below zero — add your first recharge with the card’s current balance'
              : low
                ? `⚠️ Low — about ${tripsLeft} trip${tripsLeft === 1 ? '' : 's'} left, recharge soon`
                : `≈ ${tripsLeft} bus trips · auto-deducts whenever you pay with Pasmo`}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowRecharge(true)}
          className="btn-primary shrink-0 px-3.5 py-2 text-xs"
        >
          + Recharge
        </button>
      </div>

      {recent.length > 0 && (
        <CollapsibleSection icon={<History size={16} />} title="Recharge history" subtitle={`${recharges.length} top-up${recharges.length === 1 ? '' : 's'}`}>
          <div className="space-y-1">
            {recent.map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-2 text-xs text-gray-600 dark:text-gray-300">
                <span className="min-w-0 truncate">
                  {toDate(r.date)?.toLocaleDateString()}
                  {r.note && <span className="text-gray-500 dark:text-gray-400"> · {r.note}</span>}
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  <span className="font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                    +{formatJPY(r.amount)}
                  </span>
                  <button
                    type="button"
                    onClick={() => onDelete(r.id)}
                    aria-label="Delete recharge"
                    className="flex h-11 w-11 items-center justify-center rounded-full text-gray-400 transition-all hover:text-red-500 active:scale-90 touch-manipulation dark:text-gray-500 dark:hover:text-red-400"
                  >
                    <Trash2 size={13} />
                  </button>
                </span>
              </div>
            ))}
          </div>
        </CollapsibleSection>
      )}

      {showRecharge && (
        <RechargeSheet
          onAdd={onAdd}
          onClose={() => setShowRecharge(false)}
        />
      )}
    </div>
  )
}
