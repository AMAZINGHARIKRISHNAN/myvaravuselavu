import { useState } from 'react'
import { useSettings } from '../../hooks/useSettings'
import { toDateInputValue, parseDateInput } from '../../lib/format'
import { COMMUTE_LEGS, COMMUTE_METHODS, OTHER_LEG, dateKey } from '../../lib/commute'
import { legFare } from '../../lib/commuteMode'
import BottomSheet from '../ui/BottomSheet'
import MethodPills from './MethodPills'

const TRIP_KINDS = [...COMMUTE_LEGS, { key: OTHER_LEG, label: 'Other trip', emoji: '🧳' }]

export default function TripSheet({ cfg, initial, onSave, onClose }) {
  const { settings } = useSettings()
  const [leg, setLeg] = useState(initial?.leg ?? 'toOffice')
  // Other trips are logged as a route: from → to. Older trips only stored a
  // single `purpose` string, so fall those back into the destination field.
  const [fromPlace, setFromPlace] = useState(initial?.fromPlace ?? '')
  const [toPlace, setToPlace] = useState(initial?.toPlace ?? (initial?.fromPlace ? '' : initial?.purpose ?? ''))
  const [amount, setAmount] = useState(
    initial?.amount != null
      ? String(initial.amount)
      : initial?.leg === OTHER_LEG
        ? '' // personal outings have no standard fare — start blank
        : String(legFare(cfg, initial?.leg ?? 'toOffice') || '')
  )
  const [method, setMethod] = useState(initial?.method ?? cfg.method ?? 'Pasmo')
  const [note, setNote] = useState(initial?.note ?? '')
  const [date, setDate] = useState(toDateInputValue(initial?.date))
  const [reimbursable, setReimbursable] = useState(
    initial ? initial.reimbursable === true || (initial.reimbursable !== false && initial.leg !== OTHER_LEG) : true
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const isOther = leg === OTHER_LEG
  // Other trips can be paid from any account, not just the transit cards.
  const methods = isOther
    ? [...COMMUTE_METHODS, ...(settings?.accounts || []).map((a) => a.label).filter((l) => !COMMUTE_METHODS.includes(l))]
    : COMMUTE_METHODS

  const pickKind = (key) => {
    setLeg(key)
    // Sensible default only — the checkbox below can still flip it either way.
    if (!initial?.id) setReimbursable(key !== OTHER_LEG)
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    const amountNum = parseFloat(amount) || 0
    if (amountNum <= 0) {
      setError('Enter the fare amount.')
      return
    }
    if (isOther && !toPlace.trim()) {
      setError('Where did this trip go? e.g. Kokura station, Mall')
      return
    }
    // A readable route string kept in sync with the two fields, so every
    // screen that already shows `purpose` (history, calendar) needs no change.
    const routeText = fromPlace.trim()
      ? `${fromPlace.trim()} → ${toPlace.trim()}`
      : toPlace.trim()
    if (!parseDateInput(date)) {
      setError('Pick a date.')
      return
    }
    setSaving(true)
    setError('')
    try {
      const parsedDate = parseDateInput(date)
      await onSave({
        date: parsedDate,
        dateKey: dateKey(parsedDate),
        leg,
        purpose: isOther ? routeText : null,
        fromPlace: isOther ? fromPlace.trim() : null,
        toPlace: isOther ? toPlace.trim() : null,
        amount: amountNum,
        method,
        note: note.trim(),
        reimbursable,
        claimId: initial?.claimId ?? null,
      })
      onClose()
    } catch {
      setError('Could not save. Try again.')
      setSaving(false)
    }
  }

  return (
    <BottomSheet as="form" onSubmit={handleSubmit} onClose={onClose} title={initial?.id ? 'Edit trip' : 'Add trip'}>
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      <div className="space-y-1 text-xs text-gray-500 dark:text-gray-400">
        <p>What kind of trip?</p>
        <div className="grid grid-cols-3 gap-2">
          {TRIP_KINDS.map((l) => (
            <button
              key={l.key}
              type="button"
              onClick={() => pickKind(l.key)}
              className={`rounded-xl border py-2.5 text-xs font-semibold transition-transform active:scale-95 touch-manipulation ${
                leg === l.key
                  ? 'border-indigo-600 bg-indigo-600 text-white dark:border-indigo-500 dark:bg-indigo-500'
                  : 'border-gray-200 bg-gray-100/80 text-gray-700 dark:border-transparent dark:bg-neutral-800/50 dark:text-gray-300'
              }`}
            >
              {l.emoji} {l.label}
            </button>
          ))}
        </div>
      </div>

      {isOther && (
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
            From
            <input
              value={fromPlace}
              onChange={(e) => setFromPlace(e.target.value)}
              placeholder="e.g. Home"
              className="input"
            />
          </label>
          <label className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
            To
            <input
              value={toPlace}
              onChange={(e) => setToPlace(e.target.value)}
              placeholder="e.g. Kokura station"
              className="input"
            />
          </label>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <label className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
          Fare (¥)
          <input type="number" step="any" required value={amount} onChange={(e) => setAmount(e.target.value)} className="input" />
        </label>
        <label className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
          Date
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="input" />
        </label>
      </div>

      <div className="space-y-1 text-xs text-gray-500 dark:text-gray-400">
        <p>How did you pay?</p>
        <MethodPills value={method} onChange={setMethod} options={methods} />
      </div>

      <label className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
        {isOther ? 'Note (optional)' : 'Route note (for the days you went a different way)'}
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={isOther ? 'e.g. round trip with roommate' : 'e.g. via Kokura station, train + bus'}
          className="input"
        />
      </label>

      <label className="flex items-center gap-2.5 text-xs text-gray-600 dark:text-gray-300">
        <input
          type="checkbox"
          checked={reimbursable}
          onChange={(e) => setReimbursable(e.target.checked)}
          className="h-4 w-4 accent-indigo-600"
        />
        {isOther
          ? '🏢 Office pays this back (business errand) — joins the claim list'
          : '🏢 Office trip — the company reimburses this'}
      </label>

      <button type="submit" disabled={saving} className="btn-primary w-full py-3 text-sm">
        {saving ? 'Saving…' : 'Save trip'}
      </button>
    </BottomSheet>
  )
}
