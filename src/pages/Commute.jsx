import { useCallback, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { useCollection } from '../hooks/useCollection'
import { legPayload, useCommuteActions } from '../hooks/useCommuteActions'
import { useUndoableDelete } from '../hooks/useUndoableDelete'
import { useSettings } from '../hooks/useSettings'
import { useToday } from '../hooks/useToday'
import { useToast } from '../context/ToastContext'
import { useAuth } from '../context/AuthContext'
import { queueOps } from '../lib/firestore'
import { formatJPY, toDate } from '../lib/format'
import { OTHER_LEG, claimStage, dateKey, sumTrips, tripLocked } from '../lib/commute'
import { commutePerDay, commuteSwitchedOn } from '../lib/commuteMode'
import { cardBalance } from '../lib/wallet'
import FloatingActionButton from '../components/ui/FloatingActionButton'
import Skeleton from '../components/ui/Skeleton'
import PassCard from '../components/commute/PassCard'
import PasmoCard from '../components/commute/PasmoCard'
import CalendarCard from '../components/commute/CalendarCard'
import DaySheet from '../components/commute/DaySheet'
import CommuteDue from '../components/commute/CommuteDue'
import CommuteMode from '../components/commute/CommuteMode'
import TodayCard from '../components/commute/TodayCard'
import TripSheet from '../components/commute/TripSheet'

export default function Commute() {
  const today = useToday()
  const { settings, loading: settingsLoading } = useSettings()
  const cfg = settings?.commute
  const trips = useCollection('commuteTrips')
  // Claims are read-only here: this page logs the trips, the Reimbursements
  // page owns everything about getting the money back. All that's needed is
  // knowing which days are already on a report, so the calendar can grey them.
  const claims = useCollection('commuteClaims')
  const recharges = useCollection('pasmoRecharges')
  // Read-only: office purchases paid with Pasmo also come off the card.
  const officeItems = useCollection('officeReimbursements')
  const passes = useCollection('commutePasses')
  // Full expense feed: the Pasmo balance deducts EVERY expense paid with
  // Pasmo, no matter where in the app it was logged.
  const allExpenses = useCollection('expenses')
  // Money moved off the card (to a bank or to cash) lowers its balance too.
  const accountEntries = useCollection('accountEntries')
  const { user } = useAuth()
  const { toast } = useToast()
  // Every write here goes through the outbox: it is on the phone at once and
  // uploads by itself, so no button ever waits on the server. A write the
  // server later refuses shows in the sync card with "Try again".
  const queue = useCallback((ops, label) => queueOps(user.uid, ops, { label }).ids, [user])
  // A write that could not even be queued must say so — it used to fail
  // silently from the Today card, the calendar and the day sheet.
  const attempt = (fn) => {
    try {
      fn()
    } catch (err) {
      toast(`⚠️ ${err?.message || 'Could not save that'} — try again`)
    }
  }

  const [editingTrip, setEditingTrip] = useState(null)
  const [showTripSheet, setShowTripSheet] = useState(false)

  // Passes are part of this gate on purpose: logging has to know whether a
  // pass covers the day before it decides to mirror fare as spending, and
  // an empty not-yet-loaded pass list would say "no pass" and double-count.
  const loading = settingsLoading || trips.loading || claims.loading || passes.loading

  // ---- Trip writes, mirrored into the main expense books ----

  const { logDays, addTripSynced, updateTripSynced, removeTripSynced, addPassSynced, removePassSynced } =
    useCommuteActions({ trips, passes, expenses: allExpenses, queue })

  // Deleting a trip or a recharge gets the same undo toast as every other
  // single-record delete; until it expires the row is simply hidden.
  const tripUndo = useUndoableDelete((id) => attempt(() => removeTripSynced(id)), 'Trip')
  const rechargeUndo = useUndoableDelete(
    (id) => attempt(() => queue([{ op: 'delete', name: 'pasmoRecharges', id }], 'Delete recharge')),
    'Recharge'
  )
  const liveTrips = useMemo(
    () => trips.data.filter((t) => !tripUndo.pendingIds.has(t.id)),
    [trips.data, tripUndo.pendingIds]
  )
  const liveRecharges = useMemo(
    () => recharges.data.filter((r) => !rechargeUndo.pendingIds.has(r.id)),
    [recharges.data, rechargeUndo.pendingIds]
  )

  // Days are added by commute mode (CommuteDue) while its switch is on, or by
  // hand here. The old auto-log settings have no start date and do nothing.

  // ---- Derived views ----

  const todayKey = dateKey(today)
  const todayTrips = liveTrips.filter((t) => t.dateKey === todayKey)

  // Pasmo wallet: money loaded on minus money spent with it, app-wide.
  const pasmoBalance = useMemo(
    () => cardBalance('Pasmo', liveRecharges, allExpenses.data, officeItems.data, passes.data, accountEntries.data),
    [liveRecharges, allExpenses.data, officeItems.data, passes.data, accountEntries.data]
  )
  const pasmoRecharges = useMemo(
    () => liveRecharges.filter((r) => (r.card || 'Pasmo') === 'Pasmo'),
    [liveRecharges]
  )

  // Which claim a trip belongs to, only so the calendar can show a day as
  // already filed. Nothing on this page changes a claim.
  const pendingClaimIds = useMemo(
    () => new Set(claims.data.filter((c) => claimStage(c) !== 'paid').map((c) => c.id)),
    [claims.data]
  )
  const approvedClaimIds = useMemo(
    () => new Set(claims.data.filter((c) => claimStage(c) === 'paid').map((c) => c.id)),
    [claims.data]
  )

  // Reimbursable trips not yet on any report — the count and total shown on
  // the card that links across to Reimbursements.
  const unclaimed = useMemo(
    () => liveTrips.filter((t) => t.reimbursable !== false && !t.claimId),
    [liveTrips]
  )
  const claimableDays = useMemo(
    () => new Set(unclaimed.map((t) => t.dateKey || dateKey(toDate(t.date) || new Date()))).size,
    [unclaimed]
  )

  // Calendar: empty days get MARKED first, then one OK logs a full commute,
  // there and back, on every marked day. Logged days open for editing.
  const [daySheetKey, setDaySheetKey] = useState(null)
  const markDays = (dayKeys) => {
    logDays(dayKeys, cfg)
    toast(
      `✓ ${dayKeys.length} commute day${dayKeys.length === 1 ? '' : 's'} added, ${formatJPY(
        dayKeys.length * commutePerDay(cfg)
      )}`
    )
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    )
  }

  // Switched off, the page is just the switch. Nothing recorded is lost.
  if (!commuteSwitchedOn(cfg)) {
    const past = new Set(trips.data.map((t) => t.dateKey)).size
    return (
      <div className="space-y-3">
        <CommuteMode />
        {past > 0 && (
          <p className="px-1 text-xs text-gray-400">
            {past === 1 ? '1 past commute day is' : `${past} past commute days are`} kept. Switch on to see or change{' '}
            {past === 1 ? 'it' : 'them'}.
          </p>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-4 pb-16 lg:pb-0">
      <CommuteMode />
      <CommuteDue />

      <TodayCard
        cfg={cfg}
        todayTrips={todayTrips}
        onLog={(leg) =>
          attempt(() =>
            addTripSynced(legPayload(cfg, leg.key, new Date(), todayKey))
          )
        }
        onEdit={(t) => {
          // Same lock as the day sheet: a trip on a report is the office's
          // figure now, and editing it here would move a filed total.
          if (tripLocked(t)) {
            toast('🔒 In a claim — ungroup it first to edit')
            return
          }
          setEditingTrip(t)
          setShowTripSheet(true)
        }}
        onAddOther={() => {
          // Prefill (no id) → TripSheet opens on the "other" kind for today.
          setEditingTrip({ leg: OTHER_LEG, date: new Date() })
          setShowTripSheet(true)
        }}
      />

      {/* ---- Commuter pass: a flat cost against the per-day rate the office
              reimburses. Every day past break-even is profit. ---- */}
      <PassCard
        passes={passes.data}
        trips={liveTrips}
        fare={commutePerDay(cfg)}
        onAdd={addPassSynced}
        onUpdate={(id, data) =>
          attempt(() => queue([{ op: 'update', name: 'commutePasses', id, data }], 'Commuter pass'))
        }
        onDelete={(id) => attempt(() => removePassSynced(id))}
      />

      {/* ---- Pasmo wallet: recharge + live balance; spending with Pasmo
              anywhere in the app deducts automatically ---- */}
      <PasmoCard
        balance={pasmoBalance}
        fare={cfg.fare || 280}
        loading={recharges.loading || allExpenses.loading}
        recharges={pasmoRecharges}
        onAdd={(data) => queue([{ op: 'set', name: 'pasmoRecharges', data }], `${formatJPY(data.amount)} onto Pasmo`)}
        onDelete={rechargeUndo.requestDelete}
      />

      {/* ---- Calendar: mark the days you commuted, hit OK, each day gets
              its full up-and-down. Colored days open for editing. ---- */}
      <CalendarCard
        cfg={cfg}
        trips={liveTrips}
        pendingClaimIds={pendingClaimIds}
        approvedClaimIds={approvedClaimIds}
        todayKey={todayKey}
        onOpenDay={setDaySheetKey}
        onLogDays={markDays}
        onLogFailed={() => toast('⚠️ Could not log those days — check your connection and try again')}
      />

      {/* ---- Claiming lives on the Reimbursements page ----
              Commute days flow there on their own; bundling them into a
              report, receipts, approvals and the money landing are all
              tracked in one place so nothing is counted twice. ---- */}
      {claimableDays > 0 && (
        <Link
          to="/reimbursements"
          className="card flex items-center gap-3 p-4 transition-transform active:scale-[0.99] touch-manipulation"
        >
          <span className="text-xl" aria-hidden="true">💼</span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-gray-900 dark:text-gray-100">
              Ready to claim
            </span>
            <span className="block text-xs text-gray-500 dark:text-gray-400">
              {claimableDays} commute day{claimableDays === 1 ? '' : 's'} waiting to go on a report
            </span>
          </span>
          <span className="shrink-0 text-sm font-bold tabular-nums text-amber-600 dark:text-amber-400">
            {formatJPY(sumTrips(unclaimed))}
          </span>
          <ChevronRight size={16} className="shrink-0 text-gray-400" aria-hidden="true" />
        </Link>
      )}

      <FloatingActionButton
        label="Add a trip"
        onClick={() => {
          setEditingTrip(null)
          setShowTripSheet(true)
        }}
      />

      {showTripSheet && (
        <TripSheet
          cfg={cfg}
          initial={editingTrip}
          onSave={(payload) => {
            if (editingTrip?.id) updateTripSynced(editingTrip.id, payload)
            else addTripSynced(payload)
          }}
          onClose={() => {
            setShowTripSheet(false)
            setEditingTrip(null)
          }}
        />
      )}
      {daySheetKey && (
        <DaySheet
          dayKey={daySheetKey}
          cfg={cfg}
          trips={liveTrips.filter((t) => t.dateKey === daySheetKey)}
          pendingClaimIds={pendingClaimIds}
          approvedClaimIds={approvedClaimIds}
          onLogLeg={(leg, day) =>
            attempt(() =>
              addTripSynced(legPayload(cfg, leg.key, day, dateKey(day)))
            )
          }
          onAddOther={(day) => {
            setDaySheetKey(null)
            setEditingTrip({ leg: OTHER_LEG, date: day })
            setShowTripSheet(true)
          }}
          onEditTrip={(t) => {
            if (tripLocked(t)) {
              toast('🔒 In a claim — ungroup it first to edit')
              return
            }
            setDaySheetKey(null)
            setEditingTrip(t)
            setShowTripSheet(true)
          }}
          onDeleteTrip={(t) => {
            if (tripLocked(t)) {
              toast('🔒 In a claim — ungroup it first to delete')
              return
            }
            tripUndo.requestDelete(t.id)
          }}
          onClose={() => setDaySheetKey(null)}
        />
      )}
    </div>
  )
}
