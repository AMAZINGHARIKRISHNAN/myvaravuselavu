import { useMemo, useState } from 'react'
import { Repeat } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { useCollection } from '../../hooks/useCollection'
import { useRecurring } from '../../hooks/useRecurring'
import { useSettings } from '../../hooks/useSettings'
import { useToday } from '../../hooks/useToday'
import { queueOps } from '../../lib/firestore'
import { formatByCountry } from '../../lib/format'
import { asRecurring, findMonthlyPayments } from '../../lib/monthlyFinder'

const MAX_REMEMBERED = 60

const ordinal = (n) => {
  const tens = n % 100
  return `${n}${tens > 10 && tens < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`
}

// “You pay this every month. Shall I remind you?” One at a time, and a no is
// remembered for good.
export default function MonthlyFound() {
  const { user } = useAuth()
  const { toast } = useToast()
  const today = useToday()
  const { settings, loading, save } = useSettings()
  const recurring = useRecurring()
  const expenses = useCollection('expenses')
  // Answered here, until the saved answer comes back.
  const [answered, setAnswered] = useState(() => new Set())

  const dismissed = settings?.notMonthly
  const found = useMemo(
    () => findMonthlyPayments(expenses.data, { recurring: recurring.data, dismissed: dismissed || [], today }),
    [expenses.data, recurring.data, dismissed, today]
  )
  const next = found.find((p) => !answered.has(p.key))
  if (loading || recurring.loading || expenses.loading || !settings || !next) return null

  const answer = (key, on) =>
    setAnswered((s) => {
      const copy = new Set(s)
      if (on) copy.add(key)
      else copy.delete(key)
      return copy
    })

  const add = () => {
    answer(next.key, true)
    try {
      queueOps(user.uid, [{ op: 'set', name: 'recurring', data: asRecurring(next) }], { label: `Monthly · ${next.label}` })
      toast(`✓ ${next.label} is now monthly`)
    } catch (err) {
      answer(next.key, false)
      toast(`⚠️ ${err?.message || 'Could not save.'}`)
    }
  }

  const refuse = () => {
    answer(next.key, true)
    Promise.resolve()
      .then(() => save({ notMonthly: [...(dismissed || []), next.key].slice(-MAX_REMEMBERED) }))
      .catch(() => {}) // asked again next time, which is harmless
  }

  return (
    <section aria-label="Monthly payment found" className="card space-y-3 p-4">
      <div className="flex items-start gap-3">
        <span className="icon-tile">
          <Repeat size={16} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-white">Is {next.label} a monthly payment?</h2>
          <p className="text-xs leading-relaxed text-gray-400">
            {formatByCountry(next.amount, next.country)} around the {ordinal(next.day)}, {next.times} times so far. If yes, Home
            will remind you each month and it is counted in “safe to spend”.
          </p>
        </div>
      </div>
      <div className="flex gap-2">
        <button type="button" onClick={refuse} className="btn-ghost min-h-11 flex-1 text-sm">
          No
        </button>
        <button type="button" onClick={add} className="btn-primary min-h-11 flex-1 text-sm">
          Yes, monthly
        </button>
      </div>
    </section>
  )
}
