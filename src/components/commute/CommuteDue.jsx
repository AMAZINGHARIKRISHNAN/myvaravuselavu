import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { TrainFront } from 'lucide-react'
import { format } from 'date-fns'
import { useSettings } from '../../hooks/useSettings'
import { useCollection } from '../../hooks/useCollection'
import { useCommuteActions } from '../../hooks/useCommuteActions'
import { useToday } from '../../hooks/useToday'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { queueOps } from '../../lib/firestore'
import { passCovering } from '../../lib/passes'
import { formatJPY } from '../../lib/format'
import { commutePerDay, commuteSwitchedOn, dueCommuteDays, keyToDate } from '../../lib/commuteMode'

// Commute days that have come round, the way recurring bills do: added by
// themselves, or offered as one tap. Only one of the two ever runs, so a day
// cannot be handled twice. Both check the switch first: a switched-off commute
// opens no listeners at all.

// The card, for "Home asks first". On Home and on the Commute page.
export default function CommuteDue() {
  const cfg = useSettings().settings?.commute
  return commuteSwitchedOn(cfg) && cfg.autoAdd === false ? <DueCard cfg={cfg} /> : null
}

// The other way. Draws nothing and sits in the shell, so days are added
// whichever page the app is opened on.
export function CommuteAutoAdd() {
  const cfg = useSettings().settings?.commute
  return commuteSwitchedOn(cfg) && cfg.autoAdd !== false ? <AutoAdd cfg={cfg} /> : null
}

function AutoAdd({ cfg }) {
  const { due, settle } = useDueDays(cfg)
  useEffect(() => {
    if (due.length > 0) settle(due)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [due])
  return null
}

const count = (n) => `${n} day${n === 1 ? '' : 's'}`

function useDueDays(cfg) {
  const today = useToday()
  const { user } = useAuth()
  const { toast } = useToast()
  const trips = useCollection('commuteTrips')
  const passes = useCollection('commutePasses')
  const expenses = useCollection('expenses')
  const queue = useCallback((ops, label) => queueOps(user.uid, ops, { label }).ids, [user])
  const { logDays } = useCommuteActions({ trips, passes, expenses, queue })

  // Days handed over in this visit. The trips and the settings come back in
  // separate updates, and a day must not be offered again between the two.
  const posted = useRef(new Set())
  const [handled, setHandled] = useState(() => new Set())

  // An empty list that is still loading would say "nothing logged" and "no
  // pass", and add days twice.
  const ready = [trips, passes, expenses].every((c) => !c.loading && !c.error)
  const due = useMemo(
    () => (ready ? dueCommuteDays(cfg, trips.data, today).filter((k) => !handled.has(k)) : []),
    [ready, cfg, trips.data, today, handled]
  )

  const perDay = commutePerDay(cfg)
  // A pass has already paid for the days it covers.
  const costOf = (keys) => keys.filter((k) => !passCovering(passes.data, keyToDate(k))).length * perDay

  // Deals with every day on offer: `add` is logged, the rest is skipped.
  const settle = (add) => {
    if (due.some((k) => posted.current.has(k))) return
    due.forEach((k) => posted.current.add(k))
    try {
      logDays(add, cfg, { doneThrough: due.at(-1) })
      setHandled((h) => new Set([...h, ...due]))
      toast(add.length > 0 ? `✓ Commute added: ${count(add.length)}, ${formatJPY(costOf(add))}` : 'Commute skipped')
    } catch (err) {
      due.forEach((k) => posted.current.delete(k))
      toast(`⚠️ ${err?.message || 'Could not add the commute'} Try again.`)
    }
  }

  return { due, settle, costOf }
}

function DueCard({ cfg }) {
  const { due, settle, costOf } = useDueDays(cfg)
  const [leftOut, setLeftOut] = useState(() => new Set())
  if (due.length === 0) return null

  const several = due.length > 1
  const chosen = due.filter((k) => !leftOut.has(k))
  const toggle = (k) =>
    setLeftOut((s) => {
      const n = new Set(s)
      if (!n.delete(k)) n.add(k)
      return n
    })

  return (
    <section aria-label="Commute to add" className="card space-y-3 p-4">
      <div className="flex items-center gap-3">
        <span className="icon-tile">
          <TrainFront size={16} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-white">
            {several ? 'Which days did you travel?' : `Did you travel on ${format(keyToDate(due[0]), 'EEE d MMM')}?`}
          </h2>
          <p className="truncate text-xs text-gray-400">
            {several
              ? 'Tap a day you stayed home to leave it out'
              : cfg.stops?.length > 1
                ? `${cfg.stops[0]} → ${cfg.stops.at(-1)} and back`
                : 'There and back'}
          </p>
        </div>
      </div>
      {several && (
        <div className="grid max-h-48 grid-cols-5 gap-1.5 overflow-y-auto">
          {due.map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={!leftOut.has(k)}
              aria-label={format(keyToDate(k), 'EEE d MMM')}
              onClick={() => toggle(k)}
              className={`min-h-12 rounded-xl px-1 text-xs font-semibold tabular-nums touch-manipulation ${
                leftOut.has(k) ? 'bg-white/5 text-gray-400 line-through' : 'bg-indigo-300/15 text-indigo-200'
              }`}
            >
              <span className="block text-[11px] font-medium opacity-80">{format(keyToDate(k), 'EEE')}</span>
              {format(keyToDate(k), 'd MMM')}
            </button>
          ))}
        </div>
      )}
      <div className="flex gap-2">
        <button type="button" onClick={() => settle([])} className="btn-ghost min-h-11 px-4 text-sm">
          {several ? 'Skip all' : 'No'}
        </button>
        <button
          type="button"
          disabled={chosen.length === 0}
          onClick={() => settle(chosen)}
          className="btn-primary min-h-11 flex-1 text-sm"
        >
          {several ? `Add ${count(chosen.length)}` : 'Yes, add'} · {formatJPY(costOf(chosen))}
        </button>
      </div>
    </section>
  )
}
