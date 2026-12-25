import { useEffect, useMemo, useRef, useState } from 'react'
import { Bell } from 'lucide-react'
import { format } from 'date-fns'
import { useRecurring } from '../../hooks/useRecurring'
import { useSettings } from '../../hooks/useSettings'
import { useToday } from '../../hooks/useToday'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { queueOps } from '../../lib/firestore'
import { fetchLiveJpyInrRate } from '../../lib/exchangeRate'
import { formatByCountry } from '../../lib/format'
import { dueDay, pendingOccurrences, postOps, recurringCountry } from '../../lib/recurringDue'

const ICONS = { income: '💰', transfer: '💸', expense: '🧾' }

export default function RecurringDue() {
  const { data, update } = useRecurring()
  const { settings } = useSettings()
  const accounts = settings?.accounts || []
  const { user } = useAuth()
  const { toast } = useToast()
  const today = useToday()

  // Occurrences already handed over in this session, as "<item>-<month>". The
  // guard against a double tap, and against a snapshot that arrives before the
  // write it is about — the ids are fixed per month as well, so even a second
  // device posting the same month writes the same record.
  const handled = useRef(new Set())
  // Items whose Add is waiting on the exchange rate.
  const [busy, setBusy] = useState(() => new Set())

  // Every month still owed, per item — not just this one, so a due date the
  // app was not opened for is caught on the next visit instead of lost.
  const due = useMemo(
    () =>
      data
        .map((r) => ({ r, pending: pendingOccurrences(r, today) }))
        .filter((d) => d.pending.length > 0),
    [data, today]
  )

  const keyOf = (r, o) => `${r.id}-${o.monthKey}`

  // Puts the records on the phone at once through the outbox; the upload
  // finishes by itself. False when a transfer has no rate to post with.
  const post = async (r, occurrences) => {
    let rate = null
    if (r.kind === 'transfer') {
      try {
        rate = await fetchLiveJpyInrRate()
      } catch {
        rate = null
      }
    }
    const ops = postOps(r, occurrences, { rate, accounts })
    if (ops.length === 0) return false
    const months = occurrences.map((o) => format(o.date, 'MMM')).join(', ')
    queueOps(user.uid, ops, { label: `${r.label} · ${months}` })
    return true
  }

  const describe = (r) => (r.kind === 'transfer' ? `${r.label} — check the rate` : r.label)

  useEffect(() => {
    for (const { r, pending } of due) {
      if (!r.autoPost) continue
      // All of an item's months together, oldest first, or none: posting a
      // later month first would move lastGeneratedMonth past an earlier one.
      if (pending.some((o) => handled.current.has(keyOf(r, o)))) continue
      pending.forEach((o) => handled.current.add(keyOf(r, o)))
      const release = () => pending.forEach((o) => handled.current.delete(keyOf(r, o)))
      post(r, pending)
        .then((ok) => {
          if (ok) {
            toast(`✓ Auto-posted ${describe(r)}${pending.length > 1 ? ` · ${pending.length} months` : ''}`)
          } else {
            release()
            toast(`⚠️ ${r.label} not posted — no exchange rate yet, will retry`)
          }
        })
        .catch(() => {
          release()
          toast(`⚠️ Could not auto-post ${r.label} — will retry`)
        })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [due])

  const manualDue = due.filter((d) => !d.r.autoPost)
  if (manualDue.length === 0) return null

  // One month at a time, oldest first, so lastGeneratedMonth only moves forward.
  const handleAdd = async (r, o) => {
    const key = keyOf(r, o)
    if (handled.current.has(key)) return
    handled.current.add(key)
    setBusy((b) => new Set(b).add(r.id))
    try {
      if (await post(r, [o])) {
        toast(`✓ Logged ${describe(r)}`)
      } else {
        handled.current.delete(key)
        toast(`⚠️ Couldn't get today's ¥→₹ rate for ${r.label} — try again when you're online`)
      }
    } catch {
      handled.current.delete(key)
      toast(`⚠️ Could not log ${r.label} — try again`)
    } finally {
      setBusy((b) => {
        const next = new Set(b)
        next.delete(r.id)
        return next
      })
    }
  }

  // Lands on the phone at once; a refusal comes back as a toast.
  const handleSkip = (r, o) => {
    const key = keyOf(r, o)
    if (handled.current.has(key)) return
    handled.current.add(key)
    toast(`Skipped ${r.label} for ${format(o.date, 'MMMM')}`)
    Promise.resolve()
      .then(() => update(r.id, { lastGeneratedMonth: o.monthKey }))
      .catch(() => {
        handled.current.delete(key)
        toast(`⚠️ Could not skip ${r.label} — try again`)
      })
  }

  return (
    <div className="card p-4 space-y-3 border-amber-200 dark:border-amber-500/30">
      <div className="flex items-center gap-2.5">
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-400">
          <Bell size={14} aria-hidden="true" />
        </span>
        <h2 className="text-sm font-semibold text-gray-900 dark:text-gray-100">Due this month</h2>
      </div>
      <div className="space-y-2">
        {manualDue.map(({ r, pending }) => {
          const next = pending[0]
          const thisMonth = next.date.getMonth() === today.getMonth() && next.date.getFullYear() === today.getFullYear()
          const day = dueDay(r.dayOfMonth, next.date)
          return (
            <div key={r.id} className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-medium text-gray-800 truncate dark:text-gray-100">
                  {ICONS[r.kind] || '🧾'} {r.label}
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  {/* In the item's own currency, and the day it actually lands
                      on — "day 31" in February is a promise the calendar
                      can't keep. A missed month says which month. */}
                  {formatByCountry(r.amount, recurringCountry(r, accounts))} ·{' '}
                  {thisMonth ? `day ${day}` : `missed ${format(next.date, 'd MMM')}`}
                  {thisMonth && day !== r.dayOfMonth && ` (set to ${r.dayOfMonth} — month end)`}
                  {pending.length > 1 && ` · ${pending.length - 1} more after this`}
                </p>
              </div>
              <div className="flex gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleSkip(r, next)}
                  className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-gray-500 transition-transform active:scale-90 dark:text-gray-400"
                >
                  Skip
                </button>
                <button
                  type="button"
                  disabled={busy.has(r.id)}
                  onClick={() => handleAdd(r, next)}
                  className="btn-primary px-3 py-1.5 text-xs"
                >
                  {busy.has(r.id) ? '…' : 'Add'}
                </button>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
