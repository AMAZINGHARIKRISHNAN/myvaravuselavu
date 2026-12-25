import { useState } from 'react'
import { useQueuedSave } from '../../hooks/useQueuedSave'
import { useToast } from '../../context/ToastContext'
import { formatByCountry } from '../../lib/format'
import { CATEGORY_ICONS } from '../../lib/constants'
import { applyAnswer, checkOps, toOps, validateDraft } from '../../lib/storyIntake'
import AnswerChips from './AnswerChips'

// A proposed set of records, its unanswered questions, and a Save button.
//
// Lives apart from the sheet that asks the model, so the review step can be
// tested on its own. The rule it enforces is the same
// wherever it appears: the model proposed this, a person confirms it, and
// nothing is written before they do.
export default function StoryDraft({ draft, setDraft, vocab, onDone }) {
  const queueSave = useQueuedSave()
  const { toast } = useToast()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const answer = (recordIndex, field, value) => {
    setDraft((d) => {
      const records = d.records.map((r, i) =>
        i === recordIndex ? applyAnswer(r, field, value, vocab) : r
      )
      // Re-checked from scratch, so answering one thing can clear another —
      // picking a card settles the currency question along with it.
      return validateDraft({ records: records.map(toRaw), questions: [] }, vocab)
    })
  }

  const save = () => {
    if (checkOps(draft.records).length > 0) {
      setError('Something did not add up — use the normal form for this one.')
      return
    }
    const count = `${draft.records.length} record${draft.records.length === 1 ? '' : 's'}`
    try {
      // Done once the write is on the phone; the upload finishes later.
      const queued = queueSave(toOps(draft.records), { label: count })
      if (!queued) return
      setBusy(true)
      toast(`✓ ${count} saved`)
      onDone?.()
    } catch {
      setError('Could not save. Try again.')
    }
  }

  return (
    <div className="space-y-3">
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      {/* Questions first: these are the things it refused to guess. */}
      {draft.questions.map((q) => (
        <div key={`${q.recordIndex}-${q.field}`} className="rounded-xl bg-indigo-500/10 p-3">
          <p className="text-xs font-medium text-indigo-700 dark:text-indigo-300">{q.ask}</p>
          <AnswerChips field={q.field} vocab={vocab} onAnswer={(v) => answer(q.recordIndex, q.field, v)} />
        </div>
      ))}

      <div className="space-y-2">
        {draft.records.map((r, i) => (
          <DraftRow key={i} record={r} />
        ))}
      </div>

      <button
        type="button"
        onClick={save}
        disabled={busy || !draft.ready}
        className="btn-primary w-full py-3 text-sm disabled:opacity-50"
      >
        {draft.ready ? `Save ${draft.records.length}` : 'Answer the questions above'}
      </button>
    </div>
  )
}


function DraftRow({ record }) {
  if (record.kind === 'trip') {
    return (
      <div className="card p-3 text-xs">
        <p className="font-semibold text-gray-900 dark:text-gray-100">🧳 {record.name || '—'}</p>
        <p className="text-gray-500 dark:text-gray-400">
          {record.startDate?.toLocaleDateString()}
          {record.endDate && ` → ${record.endDate.toLocaleDateString()}`}
          {record.carrier && ` · ${record.carrier}`}
        </p>
      </div>
    )
  }
  if (record.kind === 'loss') {
    return (
      <div className="card p-3 text-xs">
        <p className="font-semibold text-gray-900 dark:text-gray-100">
          📉 {record.label} · {record.amount ? formatByCountry(record.amount, 'JP') : '—'}
        </p>
        <p className="text-gray-500 dark:text-gray-400">Money not earned — logged as a loss</p>
      </div>
    )
  }
  if (record.kind === 'income') {
    return (
      <div className="card p-3 text-xs">
        <p className="font-semibold text-gray-900 dark:text-gray-100">
          💰 {record.source} ·{' '}
          {record.amount ? formatByCountry(record.amount, record.country || 'JP') : '—'}
        </p>
        <p className="text-gray-500 dark:text-gray-400">into {record.account || '—'}</p>
      </div>
    )
  }
  return (
    <div className="card p-3 text-xs">
      <p className="font-semibold text-gray-900 dark:text-gray-100">
        {CATEGORY_ICONS[record.category] || '📌'} {record.note || record.store || record.category} ·{' '}
        {record.amount ? formatByCountry(record.amount, record.country || 'JP') : '—'}
      </p>
      <p className="text-gray-500 dark:text-gray-400">
        {record.category} · {record.paymentMethod || 'which account?'}
        {record.date && ` · ${record.date.toLocaleDateString()}`}
      </p>
    </div>
  )
}

// The validator works on the raw shape a model returns, so an answered record
// goes back through it in that shape rather than by a second, divergent path.
const toRaw = (r) => ({
  ...r,
  startDate: r.startDate instanceof Date ? iso(r.startDate) : r.startDate,
  endDate: r.endDate instanceof Date ? iso(r.endDate) : r.endDate,
  date: r.date instanceof Date ? iso(r.date) : r.date,
})

const iso = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
