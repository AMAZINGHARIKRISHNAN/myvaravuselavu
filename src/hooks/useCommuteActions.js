import { addPassOps, passCovering, removePassOps } from '../lib/passes'
import { COMMUTE_LEGS, tripDisplay, tripMirrorExpense, tripMirrorNote } from '../lib/commute'
import { keyToDate, legFare, routeText } from '../lib/commuteMode'
import { formatJPY } from '../lib/format'

// Days go in as few commits as possible. Chunked because Firestore caps a
// commit at 500 operations and a day costs up to four. What has to be atomic
// is a day's trips and their expenses, and those always share a chunk.
const DAYS_PER_COMMIT = 100

// What one leg of an ordinary commuting day is recorded as.
export const legPayload = (cfg, leg, date, key) => ({
  date,
  dateKey: key,
  leg,
  amount: legFare(cfg, leg),
  method: cfg.method || 'Pasmo',
  note: routeText(cfg.stops, leg),
  reimbursable: true,
  claimId: null,
})

// Each trip and its expense mirror change in one commit. In particular,
// moving onto/off a pass must never leave the old expense behind on failure.
//
// `queue(ops, label)` hands the ops to the outbox and returns their ids at
// once (see queueOps): nothing here waits for the server, so a weak signal can
// never leave a button stuck on "Logging…". It throws only if the write could
// not even be queued, and callers show that.
export function useCommuteActions({ trips, passes, expenses, queue }) {
  const tripLabel = (payload) => `${formatJPY(payload.amount)} · ${tripDisplay(payload).label}`

  // A fixed id makes a calendar day's write idempotent — but only while the id
  // is free. A trip moved off its day keeps its `auto-…` id, and re-marking that
  // day used to overwrite it (it jumped back and lost its claim).
  const fixedIds = (fixedKey) => {
    if (!fixedKey) return [undefined, undefined]
    const taken = new Set([...trips.data.map((t) => t.id), ...(expenses?.data || []).map((e) => e.id)])
    const tripId = `auto-${fixedKey}`
    const expenseId = `cma-${fixedKey}`
    return taken.has(tripId) || taken.has(expenseId) ? [undefined, undefined] : [tripId, expenseId]
  }

  const tripPairOps = (payload, fixedKey = null, offset = 0) => {
    const [tripId, expenseId] = fixedIds(fixedKey)
    if (passCovering(passes.data, payload.date)) {
      return [{
        op: 'set', name: 'commuteTrips', id: tripId,
        data: () => ({ ...payload, expenseId: null, passCovered: true }),
      }]
    }
    return [
      {
        op: 'set', name: 'commuteTrips', id: tripId,
        data: (ids) => ({ ...payload, expenseId: ids[offset + 1], passCovered: false }),
      },
      {
        op: 'set', name: 'expenses', id: expenseId,
        data: (ids) => tripMirrorExpense(payload, ids[offset]),
      },
    ]
  }

  const addTripSynced = (payload) => {
    const ids = queue(tripPairOps(payload), tripLabel(payload))
    return { id: ids[0] }
  }

  // Logs whole days, there and back. `doneThrough` also moves commute mode past
  // those days, in the same commit as the last of them, so a day can never be
  // added without being ticked off, or the other way round.
  const logDays = (dayKeys, cfg, { doneThrough = null } = {}) => {
    // A leg that synced in from elsewhere since the day was marked is skipped
    // rather than logged twice.
    const logged = new Set(trips.data.map((t) => `${t.dateKey}-${t.leg}`))
    const label =
      dayKeys.length > 0 ? `🚆 ${dayKeys.length} commute day${dayKeys.length === 1 ? '' : 's'}` : 'Skip commute'
    for (let i = 0; i === 0 || i < dayKeys.length; i += DAYS_PER_COMMIT) {
      const chunk = dayKeys.slice(i, i + DAYS_PER_COMMIT)
      const ops = []
      for (const k of chunk) {
        for (const { key: leg } of COMMUTE_LEGS) {
          if (logged.has(`${k}-${leg}`)) continue
          ops.push(...tripPairOps(legPayload(cfg, leg, keyToDate(k), k), `${k}-${leg}`, ops.length))
        }
      }
      if (doneThrough) {
        const last = i + DAYS_PER_COMMIT >= dayKeys.length
        ops.push({
          op: 'update',
          name: 'profile',
          id: 'settings',
          data: { 'commute.doneThrough': last ? doneThrough : chunk.at(-1) },
        })
      }
      if (ops.length > 0) queue(ops, label)
    }
  }

  const updateTripSynced = (id, payload) => {
    const previous = trips.data.find((trip) => trip.id === id)
    if (!previous) throw new Error('This trip is no longer available. Reload and try again.')
    const label = tripLabel(payload)
    if (passCovering(passes.data, payload.date)) {
      queue([
        { op: 'update', name: 'commuteTrips', id, data: { ...payload, expenseId: null, passCovered: true } },
        ...(previous.expenseId ? [{ op: 'delete', name: 'expenses', id: previous.expenseId }] : []),
      ], label)
      return
    }
    if (!previous.expenseId) {
      queue([
        { op: 'update', name: 'commuteTrips', id, data: (ids) => ({ ...payload, expenseId: ids[1], passCovered: false }) },
        { op: 'set', name: 'expenses', data: tripMirrorExpense(payload, id) },
      ], label)
      return
    }
    // A mirror deleted elsewhere is recreated under its old id. Updating it
    // would be refused by the server ("no longer exists") on every retry.
    const mirrorGone =
      expenses && !expenses.loading && !expenses.data.some((e) => e.id === previous.expenseId)
    queue([
      { op: 'update', name: 'commuteTrips', id, data: { ...payload, passCovered: false } },
      mirrorGone
        ? { op: 'set', name: 'expenses', id: previous.expenseId, data: tripMirrorExpense(payload, id) }
        : { op: 'update', name: 'expenses', id: previous.expenseId, data: {
            amount: payload.amount,
            paymentMethod: payload.method || 'Pasmo',
            note: tripMirrorNote(payload),
            date: payload.date,
          } },
    ], label)
  }

  const removeTripSynced = (id) => {
    const trip = trips.data.find((item) => item.id === id)
    queue([
      { op: 'delete', name: 'commuteTrips', id },
      ...(trip?.expenseId ? [{ op: 'delete', name: 'expenses', id: trip.expenseId }] : []),
    ], trip ? `Delete ${tripLabel(trip)}` : 'Delete trip')
  }

  // Passes change which days book a fare, so adding or removing one re-checks
  // every trip already logged in its window, in the same commit.
  const addPassSynced = (pass) =>
    queue(addPassOps(pass, trips.data), `🎫 ${pass.label} · ${formatJPY(pass.cost)}`)

  const removePassSynced = (id) => {
    const pass = passes.data.find((p) => p.id === id)
    if (!pass) return
    queue(removePassOps(pass, passes.data, trips.data), `Delete ${pass.label || 'pass'}`)
  }

  return { tripPairOps, logDays, addTripSynced, updateTripSynced, removeTripSynced, addPassSynced, removePassSynced }
}
