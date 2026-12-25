import { useState } from 'react'
import { AlertTriangle, CalendarPlus, Check, CheckCircle2, Clock, Pencil, Plus } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { queueOps } from '../../lib/firestore'
import { deadlineRecord, deadlinesIcs, leftText, urgency } from '../../lib/tax/deadlines'
import BottomSheet from '../ui/BottomSheet'

// green done, amber action needed, red urgent: always with an icon and words.
const TONE = {
  done: { chip: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300', dot: 'bg-emerald-500', Icon: CheckCircle2 },
  late: { chip: 'bg-red-500/15 text-red-700 dark:text-red-300', dot: 'bg-red-500', Icon: AlertTriangle },
  urgent: { chip: 'bg-red-500/15 text-red-700 dark:text-red-300', dot: 'bg-red-500', Icon: AlertTriangle },
  soon: { chip: 'bg-amber-500/15 text-amber-800 dark:text-amber-300', dot: 'bg-amber-500', Icon: Clock },
  later: { chip: 'bg-gray-200 text-gray-700 dark:bg-neutral-800 dark:text-gray-300', dot: 'bg-gray-400', Icon: Clock },
}

const longDay = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })

export default function DeadlineList({ year, deadlines, today, onTab }) {
  const { user } = useAuth()
  const { toast } = useToast()
  const [editing, setEditing] = useState(null) // a deadline, 'new', or null
  const [showDone, setShowDone] = useState(false)

  const save = (deadline, changes) => {
    const data = deadlineRecord(deadline, changes)
    queueOps(user.uid, [{ op: 'set', name: 'taxDeadlines', ...(deadline.id ? { id: deadline.id } : {}), data }], { label: 'Reminder' })
  }
  const remove = (deadline) => {
    if (deadline.custom) queueOps(user.uid, [{ op: 'delete', name: 'taxDeadlines', id: deadline.id }], { label: 'Reminder' })
    else save(deadline, { hidden: true })
    toast('Reminder removed')
  }
  const download = () => {
    const url = URL.createObjectURL(new Blob([deadlinesIcs(deadlines)], { type: 'text/calendar' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `tax-dates-${year}.ics`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    toast('Calendar file saved. Open it to add the dates to your calendar.')
  }

  const done = deadlines.filter((d) => d.done)
  const shown = showDone ? deadlines : deadlines.filter((d) => !d.done)

  return (
    <section aria-label="Deadlines" className="card space-y-3 p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-gray-900 dark:text-white">Dates for {year}</h2>
        <button type="button" onClick={() => setEditing('new')} className="flex min-h-9 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
          <Plus size={13} /> Add
        </button>
      </div>

      {shown.length === 0 && <p className="text-xs text-gray-600 dark:text-gray-300">Every date for {year} is done.</p>}
      <ol className="space-y-2">
        {shown.map((d) => {
          const tone = TONE[urgency(d, today)]
          return (
            <li key={d.id} className="flex gap-3">
              <span className="mt-1.5 flex flex-col items-center">
                <span className={`h-2.5 w-2.5 rounded-full ${tone.dot}`} />
                <span className="mt-1 w-px flex-1 bg-gray-200 dark:bg-white/10" />
              </span>
              <div className="min-w-0 flex-1 pb-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400">
                    {longDay(d.date)}
                    {d.time ? `, ${d.time}` : ''}
                  </span>
                  <span className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${tone.chip}`}>
                    <tone.Icon size={11} /> {leftText(d, today)}
                  </span>
                </div>
                <p className={`text-xs font-medium ${d.done ? 'text-gray-500 line-through dark:text-gray-500' : 'text-gray-900 dark:text-gray-100'}`}>{d.title}</p>
                {d.detail && !d.done && <p className="text-[11px] text-gray-500 dark:text-gray-400">{d.detail}</p>}
                <div className="mt-1 flex flex-wrap gap-1">
                  <button type="button" onClick={() => save(d, { done: !d.done })} aria-label={`${d.done ? 'Mark not done' : 'Mark done'}: ${d.title}`} className="flex min-h-9 items-center gap-1 rounded-lg bg-gray-100 px-2.5 text-[11px] font-semibold text-gray-800 dark:bg-neutral-800 dark:text-gray-200">
                    <Check size={12} /> {d.done ? 'Not done' : 'Done'}
                  </button>
                  {!d.repeats && (
                    <button type="button" onClick={() => setEditing(d)} aria-label={`Change: ${d.title}`} className="flex min-h-9 items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-gray-600 dark:text-gray-300">
                      <Pencil size={12} /> Change
                    </button>
                  )}
                  {d.tab && !d.done && onTab && (
                    <button type="button" onClick={() => onTab(d.tab)} className="min-h-9 rounded-lg px-2 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
                      Open
                    </button>
                  )}
                </div>
              </div>
            </li>
          )
        })}
      </ol>

      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={download} className="btn-ghost flex min-h-10 items-center gap-1.5 px-3 text-xs">
          <CalendarPlus size={14} /> Add to my calendar (.ics)
        </button>
        {done.length > 0 && (
          <button type="button" onClick={() => setShowDone((v) => !v)} className="min-h-10 rounded-lg px-2 text-[11px] font-medium text-gray-600 dark:text-gray-300">
            {showDone ? 'Hide done' : `Show done (${done.length})`}
          </button>
        )}
      </div>
      <p className="text-[11px] text-gray-500 dark:text-gray-400">Reminders show here in the app. The dates repeat each year; company dates change, so set the ones your company gives.</p>

      {editing && (
        <DeadlineSheet
          year={year}
          deadline={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSave={(changes) => {
            save(editing === 'new' ? { year, custom: true } : editing, changes)
            toast('✓ Reminder saved')
            setEditing(null)
          }}
          onRemove={
            editing === 'new'
              ? null
              : () => {
                  remove(editing)
                  setEditing(null)
                }
          }
        />
      )}
    </section>
  )
}

function DeadlineSheet({ year, deadline, onClose, onSave, onRemove }) {
  const [date, setDate] = useState(deadline?.date || '')
  const [title, setTitle] = useState(deadline?.title || '')
  const own = !deadline || deadline.custom
  const ok = /^\d{4}-\d{2}-\d{2}$/.test(date) && (!own || title.trim())
  return (
    <BottomSheet
      as="form"
      title={deadline ? 'Change reminder' : `New reminder for ${year}`}
      onClose={onClose}
      onSubmit={(e) => {
        e.preventDefault()
        if (ok) onSave(own ? { date, title, custom: true } : { date })
      }}
    >
      <div className="space-y-3">
        {own ? (
          <label className="block text-xs text-gray-600 dark:text-gray-300">
            What
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} className="input mt-1" placeholder="Ask the bank for a receipt" />
          </label>
        ) : (
          <p className="text-sm font-medium text-gray-900 dark:text-white">{deadline.title}</p>
        )}
        <label className="block text-xs text-gray-600 dark:text-gray-300">
          Date
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="input mt-1" />
        </label>
        <button type="submit" disabled={!ok} className="btn-primary min-h-11 w-full disabled:opacity-50">
          Save
        </button>
        {onRemove && (
          <button type="button" onClick={onRemove} className="min-h-11 w-full rounded-xl text-sm font-medium text-red-600 dark:text-red-400">
            Remove this reminder
          </button>
        )}
      </div>
    </BottomSheet>
  )
}
