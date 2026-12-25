import { useState } from 'react'
import { daysBetween, KIND_LABEL, KIND_UNIT, UTILITY_KINDS } from '../../lib/billRead'
import { formatJPY, toDate } from '../../lib/format'
import BottomSheet from '../ui/BottomSheet'

// Check what was read off the bill before it is saved.
//
// Every figure is editable: the model reads, the person decides. When the bill
// joins a payment already logged, there is nothing to pick: that payment keeps
// its card, date and amount, and only gains the bill's dates and usage.
//
// `editing`: a bill saved before, opened from the House page. Everything can be
// changed, the day it was paid included, and it can be deleted.
export default function BillReview({ draft, methods, match, editing = false, onEdit, onSave, onDelete, onClose }) {
  const { bill, problems = [], paymentMethod, date, separate } = draft
  const [confirming, setConfirming] = useState(false)
  // A guessed match can be refused; then this is a new payment.
  const joined = match && !(separate && match.how === 'near') ? match.expense : null
  const when = (value) => toDate(value)?.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
  const what = (e) => e.store || e.note || 'payment'
  const set = (field, value) => onEdit((d) => ({ ...d, bill: { ...d.bill, [field]: value } }))
  const setDates = (field, value) =>
    onEdit((d) => {
      const next = { ...d.bill, [field]: value || null }
      const span = next.from && next.to ? daysBetween(next.from, next.to) : null
      next.days = span != null && span >= 0 ? span + 1 : null
      if (field === 'to' && value) next.period = value.slice(0, 7)
      return { ...d, bill: next }
    })
  const number = (v) => {
    const n = parseFloat(String(v).replace(/[^\d.]/g, ''))
    return Number.isFinite(n) ? n : null
  }
  const unit = bill.kind ? KIND_UNIT[bill.kind] : ''
  const canSave = bill.kind && bill.amount > 0 && (joined || (paymentMethod && date))
  const longDay = date ? new Date(`${date}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : ''

  return (
    <BottomSheet onClose={onClose} title={editing ? 'Edit the bill' : 'Check the bill'}>
      {problems.length > 0 && (
        <ul className="space-y-1 rounded-xl bg-amber-500/10 p-3 text-[11px] text-amber-300">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Kind of bill">
        {UTILITY_KINDS.map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={bill.kind === k}
            onClick={() =>
              onEdit((d) => ({
                ...d,
                bill: { ...d.bill, kind: k, unit: KIND_UNIT[k], ...(k === 'internet' ? { usage: null, lastYearUsage: null } : {}) },
              }))
            }
            className={`min-h-9 rounded-full border px-3 text-xs font-medium ${
              bill.kind === k
                ? 'border-indigo-600 bg-indigo-600 text-white'
                : 'border-gray-300/60 bg-white text-gray-600 dark:border-transparent dark:bg-neutral-800 dark:text-gray-300'
            }`}
          >
            {KIND_LABEL[k]}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <label className="block space-y-1 text-xs text-gray-500 dark:text-gray-400">
          Company
          <input type="text" value={bill.company} onChange={(e) => set('company', e.target.value)} className="input" />
        </label>
        <label className="block space-y-1 text-xs text-gray-500 dark:text-gray-400">
          Amount (¥)
          <input
            type="text"
            inputMode="numeric"
            value={bill.amount ?? ''}
            onChange={(e) => set('amount', number(e.target.value))}
            className="input tabular-nums"
          />
        </label>
        <label className="block space-y-1 text-xs text-gray-500 dark:text-gray-400">
          Used from
          <input type="date" value={bill.from || ''} onChange={(e) => setDates('from', e.target.value)} className="input" />
        </label>
        <label className="block space-y-1 text-xs text-gray-500 dark:text-gray-400">
          Used to
          <input type="date" value={bill.to || ''} onChange={(e) => setDates('to', e.target.value)} className="input" />
        </label>
        {bill.kind !== 'internet' && (
          <>
            <label className="block space-y-1 text-xs text-gray-500 dark:text-gray-400">
              Used ({unit || 'units'})
              <input
                type="text"
                inputMode="decimal"
                value={bill.usage ?? ''}
                onChange={(e) => set('usage', number(e.target.value))}
                className="input tabular-nums"
              />
            </label>
            <label className="block space-y-1 text-xs text-gray-500 dark:text-gray-400">
              Same month last year
              <input
                type="text"
                inputMode="decimal"
                placeholder="if printed"
                value={bill.lastYearUsage ?? ''}
                onChange={(e) => set('lastYearUsage', number(e.target.value))}
                className="input tabular-nums"
              />
            </label>
          </>
        )}
        <label className="block space-y-1 text-xs text-gray-500 dark:text-gray-400">
          Due date
          <input type="date" value={bill.dueDate || ''} onChange={(e) => {
              const value = e.target.value
              // A bank debit is taken on the due date: it fills an empty "Paid on".
              onEdit((d) => ({ ...d, date: d.date || value || '', bill: { ...d.bill, dueDate: value || null } }))
            }} className="input" />
        </label>
        <div className="flex items-end pb-2 text-xs text-gray-500 dark:text-gray-400">
          {bill.days ? `${bill.days} days` : 'Add both dates for the stats'}
        </div>
      </div>

      {joined ? (
        <div className="space-y-1.5 rounded-xl bg-gray-100/80 p-3 text-[11px] text-gray-600 dark:bg-neutral-800/50 dark:text-gray-300">
          <p>
            {match.how === 'same'
              ? `You saved this bill before (${formatJPY(joined.amount)}, ${when(joined.date)} in History). Saving again updates it.`
              : match.how === 'exact'
                ? `Joins the ${formatJPY(joined.amount)} ${what(joined)} payment in History on ${when(joined.date)}, so it is counted once.`
                : `Updates the ${formatJPY(joined.amount)} ${what(joined)} payment in History on ${when(joined.date)} to ${formatJPY(bill.amount)}, so it is counted once.`}
          </p>
          {match.how === 'near' && (
            <button
              type="button"
              onClick={() => onEdit((d) => ({ ...d, separate: true }))}
              className="min-h-9 font-medium text-indigo-500 underline-offset-4 hover:underline dark:text-indigo-300"
            >
              That is a different payment
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          {match?.how === 'near' && (
            <button
              type="button"
              onClick={() => onEdit((d) => ({ ...d, separate: false }))}
              className="col-span-2 min-h-9 text-left text-[11px] font-medium text-indigo-500 underline-offset-4 hover:underline dark:text-indigo-300"
            >
              Use the {formatJPY(match.expense.amount)} payment from {when(match.expense.date)} instead
            </button>
          )}
          <label className="block space-y-1 text-xs text-gray-500 dark:text-gray-400">
            Paid with
            <select
              value={paymentMethod || ''}
              onChange={(e) => onEdit((d) => ({ ...d, paymentMethod: e.target.value }))}
              className="input"
            >
              <option value="" disabled>
                Choose
              </option>
              {methods.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1 text-xs text-gray-500 dark:text-gray-400">
            Paid on
            <input type="date" value={date} onChange={(e) => onEdit((d) => ({ ...d, date: e.target.value }))} className="input" />
          </label>
          {date ? (
            <p className="col-span-2 text-[11px] text-gray-500 dark:text-gray-400">
              Shows in History on <span className="font-semibold">{longDay}</span>, under Bills. A bank debit is taken on the due date.
            </p>
          ) : (
            <p role="status" className="col-span-2 rounded-lg bg-amber-500/10 p-2 text-[11px] text-amber-300">
              When did you pay it? Pick the day, so it shows in History in the right month.
            </p>
          )}
        </div>
      )}

      <button type="button" disabled={!canSave} onClick={onSave} className="btn-primary min-h-12 w-full text-sm disabled:opacity-50">
        {bill.kind ? `Save ${KIND_LABEL[bill.kind].toLowerCase()} bill` : 'Pick the kind of bill'}
      </button>

      {editing && onDelete && (
        <button
          type="button"
          onClick={() => (confirming ? onDelete() : setConfirming(true))}
          className={`min-h-11 w-full text-xs font-medium ${confirming ? 'text-red-500' : 'text-gray-500 dark:text-gray-400'}`}
        >
          {confirming ? 'Yes, delete the bill and its payment in History' : 'Delete this bill'}
        </button>
      )}
    </BottomSheet>
  )
}
