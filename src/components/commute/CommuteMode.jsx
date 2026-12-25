import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight, TrainFront } from 'lucide-react'
import { format } from 'date-fns'
import Switch from '../ui/Switch'
import MethodPills from './MethodPills'
import RouteLine from './RouteLine'
import { useSettings } from '../../hooks/useSettings'
import { useCollection } from '../../hooks/useCollection'
import { useToday } from '../../hooks/useToday'
import { useToast } from '../../context/ToastContext'
import { dateKey } from '../../lib/commute'
import { formatJPY } from '../../lib/format'
import {
  MAX_DAYS_BACK,
  WORK_WEEK,
  commutePerDay,
  commuteStatus,
  dueCommuteDays,
  keyToDate,
  parseRoute,
  routeText,
} from '../../lib/commuteMode'

const WEEKDAYS = [
  [1, 'Mon'],
  [2, 'Tue'],
  [3, 'Wed'],
  [4, 'Thu'],
  [5, 'Fri'],
  [6, 'Sat'],
  [0, 'Sun'],
]

const showDay = (key) => format(keyToDate(key), 'd MMM yyyy')

const daysText = (days) => {
  const sorted = [...days].sort((a, b) => a - b).join()
  if (sorted === '1,2,3,4,5') return 'Mon to Fri'
  if (sorted === '0,1,2,3,4,5,6') return 'every day'
  return WEEKDAYS.filter(([n]) => days.includes(n))
    .map(([, label]) => label)
    .join(', ')
}

// The commute switch. Off: one quiet row. On: the route, what a day costs and
// the dates it runs for. `compact` is the version that sits in Settings.
export default function CommuteMode({ compact = false }) {
  const { settings, save } = useSettings()
  const { toast } = useToast()
  const today = useToday()
  const cfg = settings?.commute
  const status = commuteStatus(cfg, today)
  const on = status !== 'off'
  const [editing, setEditing] = useState(false)

  // Not awaited: the phone's copy has it at once, and waiting on the server
  // would leave the form stuck whenever the signal drops.
  const store = (commute, message) => {
    Promise.resolve()
      .then(() => save({ commute }))
      .catch(() => toast('⚠️ Could not save commute mode. Try again.'))
    toast(message)
    setEditing(false)
  }

  const flip = (next) => {
    if (next) setEditing(true)
    else if (on) store({ ...cfg, enabled: false }, 'Commute mode is off. Your past days are kept.')
    else setEditing(false)
  }

  const [chip, chipStyle] = {
    off: () => ['Off', 'bg-white/5 text-gray-400'],
    soon: () => [`Starts ${showDay(cfg.startDate)}`, 'bg-indigo-300/15 text-indigo-300'],
    on: () => ['On', 'bg-arc/15 text-arc'],
    ended: () => [`Ended ${showDay(cfg.endDate)}`, 'bg-white/5 text-gray-400'],
  }[status]()

  return (
    <section aria-label="Commute mode" className={`card space-y-4 p-4 ${status === 'on' ? 'card-live' : ''}`}>
      <div className="flex items-center gap-3">
        <span className="icon-tile">
          <TrainFront size={16} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h2 className="text-sm font-semibold text-white">Commute mode</h2>
            {/* Half-way through switching on it is neither on nor off. */}
            {(on || !editing) && (
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${chipStyle}`}>{chip}</span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-gray-400">
            {on
              ? `${formatJPY(commutePerDay(cfg))} a day, ${daysText(cfg.days ?? WORK_WEEK)}`
              : 'Adds your travel cost each working day'}
          </p>
        </div>
        <Switch checked={on || editing} onChange={flip} label="Commute mode" />
      </div>

      {on && !editing && (
        <>
          {!compact && <RouteLine stops={cfg.stops} />}
          <dl className="grid grid-cols-2 gap-2 text-xs">
            <Fact label="From" value={showDay(cfg.startDate)} />
            <Fact label="To" value={cfg.endDate ? showDay(cfg.endDate) : 'No end date'} />
            <Fact label="Paid with" value={cfg.method || 'Pasmo'} />
            <Fact label="Each working day" value={cfg.autoAdd === false ? 'Home asks first' : 'Added by itself'} />
          </dl>
          <div className="flex gap-2">
            <button type="button" onClick={() => setEditing(true)} className="btn-ghost min-h-11 flex-1 text-sm">
              Change
            </button>
            {compact && (
              <Link
                to="/commute"
                className="btn-ghost flex min-h-11 flex-1 items-center justify-center gap-1 text-sm"
              >
                Open Commute <ChevronRight size={14} aria-hidden="true" />
              </Link>
            )}
          </div>
        </>
      )}

      {editing && (
        <ModeForm cfg={cfg} wasOn={on} today={today} onSave={store} onCancel={() => setEditing(false)} />
      )}
    </section>
  )
}

function Fact({ label, value }) {
  return (
    <div className="min-w-0 rounded-xl bg-white/[0.04] px-3 py-2">
      <dt className="text-[11px] text-gray-400">{label}</dt>
      <dd className="mt-0.5 truncate font-semibold text-gray-100">{value}</dd>
    </div>
  )
}

function ModeForm({ cfg, wasOn, today, onSave, onCancel }) {
  const trips = useCollection('commuteTrips')
  const todayKey = dateKey(today)
  const [route, setRoute] = useState(cfg?.route ?? routeText(cfg?.stops))
  const [cost, setCost] = useState(commutePerDay(cfg) > 0 ? String(commutePerDay(cfg)) : '')
  const [method, setMethod] = useState(cfg?.method || 'Pasmo')
  // Switching on again starts from today, not from the old start date.
  const [from, setFrom] = useState(wasOn ? cfg.startDate : todayKey)
  const [to, setTo] = useState(wasOn ? cfg.endDate || '' : '')
  const [days, setDays] = useState(cfg?.days ?? WORK_WEEK)
  const [autoAdd, setAutoAdd] = useState(cfg?.autoAdd !== false)
  const [error, setError] = useState('')

  const { stops } = useMemo(() => parseRoute(route), [route])
  const perDay = Math.round(parseFloat(cost) || 0)

  // A cost or a card typed along with the route fills its own field, where it
  // can be seen and corrected.
  const typeRoute = (value) => {
    setRoute(value)
    const read = parseRoute(value)
    if (read.perDay !== null) setCost(String(read.perDay))
    if (read.method) setMethod(read.method)
  }

  const earliest = dateKey(
    new Date(today.getFullYear(), today.getMonth(), today.getDate() - MAX_DAYS_BACK + 1)
  )
  const problem = !(perDay > 0)
    ? 'Type what one day costs.'
    : !from
      ? 'Choose the day it starts.'
      : // A start date it already has is fine however old it is.
        from < earliest && !(wasOn && from === cfg.startDate)
        ? 'Choose a start date within the last year.'
        : to && to < from
          ? 'The end date is before the start date.'
          : days.length === 0
            ? 'Choose at least one day of the week.'
            : ''

  const next = {
    ...cfg,
    enabled: true,
    route: route.trim(),
    stops,
    perDay,
    fare: perDay / 2,
    method,
    startDate: from,
    endDate: to || null,
    days,
    autoAdd,
    // Moving the start looks at the days again. Any other change leaves the
    // days already dealt with alone.
    doneThrough: wasOn && from === cfg.startDate ? (cfg.doneThrough ?? null) : null,
  }
  const due = !problem && !trips.loading ? dueCommuteDays(next, trips.data, today) : []

  const submit = () => {
    if (problem) setError(problem)
    else onSave(next, wasOn ? '✓ Commute mode updated' : '✓ Commute mode is on')
  }

  const label = 'mb-1.5 block text-xs font-medium text-gray-300'
  return (
    <div className="space-y-4">
      <div>
        <label htmlFor="cm-route" className={label}>
          Route
        </label>
        <input
          id="cm-route"
          className="input"
          value={route}
          onChange={(e) => typeRoute(e.target.value)}
          placeholder="home > tenjin > office 560"
          autoComplete="off"
        />
        <p className="mt-1.5 text-[11px] text-gray-400">
          Short is fine. Put your changes in the middle and the day’s cost at the end.
        </p>
        {stops.length > 1 && (
          <div className="mt-2 rounded-xl bg-white/[0.04] px-3 py-2">
            <RouteLine stops={stops} />
          </div>
        )}
      </div>

      <div>
        <label htmlFor="cm-cost" className={label}>
          Cost for one day, there and back (¥)
        </label>
        <input
          id="cm-cost"
          type="number"
          inputMode="numeric"
          min="1"
          className="input"
          value={cost}
          onChange={(e) => setCost(e.target.value)}
          placeholder="560"
        />
      </div>

      <div>
        <p className={label}>Paid with</p>
        <MethodPills value={method} onChange={setMethod} />
      </div>

      <div className="space-y-1.5">
        <div className="grid grid-cols-2 gap-3">
          <div className="min-w-0">
            <label htmlFor="cm-from" className={label}>
              From
            </label>
            <input
              id="cm-from"
              type="date"
              className="input"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </div>
          <div className="min-w-0">
            <label htmlFor="cm-to" className={label}>
              To (optional)
            </label>
            <input
              id="cm-to"
              type="date"
              className="input"
              value={to}
              min={from}
              onChange={(e) => setTo(e.target.value)}
            />
          </div>
        </div>
        {to ? (
          <button type="button" onClick={() => setTo('')} className="min-h-9 text-xs font-semibold text-indigo-300">
            Remove the end date
          </button>
        ) : (
          <p className="text-[11px] text-gray-400">With no end date it runs until you switch it off.</p>
        )}
      </div>

      <div>
        <p className={label}>Days you travel</p>
        <div className="grid grid-cols-7 gap-1">
          {WEEKDAYS.map(([n, name]) => (
            <button
              key={n}
              type="button"
              aria-pressed={days.includes(n)}
              onClick={() => setDays((d) => (d.includes(n) ? d.filter((x) => x !== n) : [...d, n]))}
              className={`min-h-11 rounded-xl text-xs font-semibold transition-colors touch-manipulation ${
                days.includes(n) ? 'bg-indigo-600 text-white' : 'bg-white/5 text-gray-400'
              }`}
            >
              {name}
            </button>
          ))}
        </div>
        <p className="mt-1.5 text-[11px] text-gray-400">Japanese public holidays are skipped.</p>
      </div>

      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-gray-100">Add each day by itself</p>
          <p className="text-[11px] text-gray-400">
            {autoAdd
              ? 'Added when you open the app. Delete a day you stayed home.'
              : 'Home asks you, and you tap to add.'}
          </p>
        </div>
        <Switch checked={autoAdd} onChange={setAutoAdd} label="Add each day by itself" />
      </div>

      {due.length > 0 && (
        <p className="rounded-xl bg-indigo-300/10 px-3 py-2 text-xs text-indigo-200">
          {due.length} day{due.length === 1 ? '' : 's'} so far, {formatJPY(due.length * perDay)}.
          {autoAdd ? ' Added as soon as you save.' : ' Home will ask you about them.'}
        </p>
      )}
      {error && problem && (
        <p role="alert" className="text-sm text-red-400">
          {problem}
        </p>
      )}

      <div className="flex gap-2">
        <button type="button" onClick={onCancel} className="btn-ghost min-h-12 px-5 text-sm">
          Cancel
        </button>
        <button type="button" onClick={submit} className="btn-primary min-h-12 flex-1 text-sm">
          {wasOn ? 'Save' : 'Switch on'}
        </button>
      </div>
    </div>
  )
}
