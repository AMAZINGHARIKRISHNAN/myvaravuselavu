import { useMemo, useRef } from 'react'
import { useCollectionWriters } from '../../hooks/useCollectionWriters'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { queueOps } from '../../lib/firestore'
import { CATEGORY_ICONS } from '../../lib/constants'
import { formatByCountry } from '../../lib/format'
import { countryOf } from '../../lib/money'

// One-tap chips for the user's habitual purchases (same amount + category +
// payment method seen at least twice in the last two months). Tapping adds the
// expense immediately, dated now, with an Undo action on the toast.
//
// Saved through the outbox like every entry form: the write lands on the phone
// at once and uploads in the background, so the confirmation appears even with
// no signal. Waiting for the server meant an offline tap showed nothing, and
// the natural second tap logged the purchase twice.
const REPEAT_GUARD_MS = 1500

export default function QuickRepeat({ recentExpenses }) {
  const { user } = useAuth()
  const { remove } = useCollectionWriters('expenses')
  const { toast } = useToast()
  // Same chip twice within a moment is a double-tap, not two purchases.
  const lastTap = useRef({ key: null, at: 0 })

  const combos = useMemo(() => {
    const counts = new Map()
    for (const e of recentExpenses) {
      if (!e.amount || !e.category || !e.paymentMethod) continue
      // Commute fares are auto-logged on the Commute page — a "repeat" chip
      // here would double-count them, so keep those (and Pasmo generally,
      // which is the commute card) out of the suggestions.
      if (e.commuteTripId || e.paymentMethod === 'Pasmo') continue
      // The store is part of the habit: "¥500 at Lawson" and "¥500 at the
      // office canteen" are different chips, and repeating one keeps its shop.
      const store = (e.store || '').trim()
      // countryOf, not the stored field: a card that can only hold yen makes
      // its purchases yen even where an old record says otherwise.
      const country = countryOf(e)
      const key = `${e.category}|${e.paymentMethod}|${country}|${e.amount}|${store.toLowerCase()}`
      const entry = counts.get(key) || {
        category: e.category,
        paymentMethod: e.paymentMethod,
        country,
        amount: e.amount,
        store,
        count: 0,
      }
      entry.count++
      counts.set(key, entry)
    }
    return [...counts.values()]
      .filter((c) => c.count >= 2)
      .sort((a, b) => b.count - a.count)
      .slice(0, 3)
  }, [recentExpenses])

  if (combos.length === 0) return null

  const handleTap = (combo) => {
    const key = `${combo.category}|${combo.paymentMethod}|${combo.country}|${combo.amount}|${combo.store}`
    const now = Date.now()
    if (lastTap.current.key === key && now - lastTap.current.at < REPEAT_GUARD_MS) return
    lastTap.current = { key, at: now }
    if (navigator.vibrate) navigator.vibrate(8)
    const label = `${formatByCountry(combo.amount, combo.country)} · ${combo.category}`
    let queued
    try {
      queued = queueOps(
        user.uid,
        [
          {
            op: 'set',
            name: 'expenses',
            data: {
              amount: combo.amount,
              category: combo.category,
              country: combo.country,
              paymentMethod: combo.paymentMethod,
              store: combo.store,
              note: '',
              date: new Date(),
            },
          },
        ],
        { label }
      )
    } catch {
      toast('⚠️ Could not save — try again')
      return
    }
    toast(`✓ ${combo.category} ${formatByCountry(combo.amount, combo.country)}${combo.store ? ` · 🏪 ${combo.store}` : ''} added`, {
      actionLabel: 'Undo',
      onAction: () => remove(queued.ids[0]).catch(() => toast('⚠️ Could not undo — delete it from History')),
    })
  }

  return (
    <div className="flex gap-2 overflow-x-auto pb-0.5 [-webkit-overflow-scrolling:touch]">
      {combos.map((combo) => (
        <button
          key={`${combo.category}-${combo.paymentMethod}-${combo.amount}-${combo.store}`}
          type="button"
          onClick={() => handleTap(combo)}
          className="flex shrink-0 items-center gap-1.5 rounded-full bg-white border border-gray-300/80 px-3.5 py-2.5 text-xs font-medium text-gray-700 shadow-sm transition-transform active:scale-95 touch-manipulation dark:bg-neutral-900 dark:border-neutral-800 dark:text-gray-200"
        >
          <span className="text-sm">{CATEGORY_ICONS[combo.category] || '📌'}</span>
          {formatByCountry(combo.amount, combo.country)}
          <span className="text-gray-500 dark:text-gray-400">
            · {combo.store || combo.paymentMethod}
          </span>
        </button>
      ))}
    </div>
  )
}
