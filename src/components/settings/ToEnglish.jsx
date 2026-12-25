import { useMemo, useState } from 'react'
import { Languages, Loader2 } from 'lucide-react'
import CollapsibleSection from '../ui/CollapsibleSection'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { useCollection } from '../../hooks/useCollection'
import { queueOps } from '../../lib/firestore'
import { failureText, hasApiKey } from '../../lib/ai'
import { englishOps, findJapanese, label, toEnglish } from '../../lib/toEnglish'

// Records saved in Japanese, changed to English in one go. Shown only while
// there is something to change. Nothing is written until you have seen the
// list, and the toast can undo it.
export default function ToEnglish() {
  const { user } = useAuth()
  const { toast } = useToast()
  const expenses = useCollection('expenses')
  const income = useCollection('income')
  const recurring = useCollection('recurring')
  const transfers = useCollection('transfers')
  const windfalls = useCollection('windfalls')
  const [busy, setBusy] = useState(false)
  const [english, setEnglish] = useState(null) // Map, once read
  const [problem, setProblem] = useState('')

  const all = [expenses, income, recurring, transfers, windfalls]
  const ready = all.every((c) => !c.loading && !c.error)
  const collections = useMemo(
    () => ({
      expenses: expenses.data,
      income: income.data,
      recurring: recurring.data,
      transfers: transfers.data,
      windfalls: windfalls.data,
    }),
    [expenses.data, income.data, recurring.data, transfers.data, windfalls.data]
  )
  const found = useMemo(() => (ready ? findJapanese(collections) : []), [ready, collections])

  if (found.length === 0) return null

  const translate = async () => {
    setBusy(true)
    setProblem('')
    try {
      const map = await toEnglish(found.map((f) => f.text))
      setEnglish(map)
      if (map.size === 0) setProblem('Nothing came back in English. Try again in a minute.')
    } catch (err) {
      setProblem(failureText(err))
    } finally {
      setBusy(false)
    }
  }

  const plan = english ? englishOps(found, english, collections) : null
  const preview = english ? [...new Map(found.filter((f) => english.has(f.text)).map((f) => [f.text, f])).values()] : []

  const save = () => {
    try {
      const { done } = queueOps(user.uid, plan.ops, { label: `English for ${plan.count} records` })
      done?.catch?.(() => {})
      toast(`✓ ${plan.count} record${plan.count === 1 ? '' : 's'} now in English`, {
        actionLabel: 'Undo',
        onAction: () => queueOps(user.uid, plan.undo, { label: 'Undo English' }),
      })
      setEnglish(null)
    } catch (err) {
      toast(`⚠️ ${err?.message || 'Could not save that'} · try again`)
    }
  }

  return (
    <CollapsibleSection
      icon={<Languages size={16} />}
      title="Change Japanese to English"
      subtitle={`${found.length} saved text${found.length === 1 ? '' : 's'} still in Japanese`}
    >
      <p className="text-xs text-gray-500 dark:text-gray-400">
        Shop names, notes and payslip items saved in Japanese. Only those words are sent to Gemini,
        never amounts or dates. You see every change before it is saved.
      </p>

      {!hasApiKey() ? (
        <p className="text-xs text-amber-600 dark:text-amber-400">Add your Gemini key in the AI section above first.</p>
      ) : !english ? (
        <button
          type="button"
          onClick={translate}
          disabled={busy}
          className="btn-primary flex min-h-11 w-full items-center justify-center gap-2 text-sm disabled:opacity-60"
        >
          {busy && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
          {busy ? 'Turning them into English…' : 'Show them in English'}
        </button>
      ) : (
        <div className="space-y-2">
          <ul className="max-h-72 space-y-1 overflow-y-auto rounded-xl bg-gray-100/80 p-2.5 text-xs dark:bg-neutral-800/50">
            {preview.map((f) => (
              <li key={f.text} className="flex items-baseline gap-2">
                <span className="w-24 shrink-0 text-[10px] text-gray-400">{label(f)}</span>
                <span className="min-w-0 flex-1 truncate text-gray-500 dark:text-gray-400">{f.text}</span>
                <span aria-hidden="true" className="text-gray-400">→</span>
                <span className="min-w-0 flex-1 truncate font-medium text-gray-900 dark:text-gray-100">{english.get(f.text)}</span>
              </li>
            ))}
          </ul>
          {plan.count > 0 && (
            <button type="button" onClick={save} className="btn-primary min-h-11 w-full text-sm">
              Save English for {plan.count} record{plan.count === 1 ? '' : 's'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setEnglish(null)}
            className="min-h-11 w-full text-xs font-medium text-gray-500 dark:text-gray-400"
          >
            Not now
          </button>
        </div>
      )}
      {problem && (
        <p role="status" className="text-xs text-amber-600 dark:text-amber-400">
          {problem}
        </p>
      )}
    </CollapsibleSection>
  )
}
