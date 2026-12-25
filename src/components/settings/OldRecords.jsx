import { useMemo, useState } from 'react'
import { Wrench } from 'lucide-react'
import CollapsibleSection from '../ui/CollapsibleSection'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { useCollection } from '../../hooks/useCollection'
import { queueOps } from '../../lib/firestore'
import { findOldRecords } from '../../lib/repairOld'
import { formatJPY } from '../../lib/format'

// Passes and paid claims from before the books were corrected. The section is
// only there while something is left to fix.
export default function OldRecords() {
  const { user } = useAuth()
  const { toast } = useToast()
  const passes = useCollection('commutePasses')
  const trips = useCollection('commuteTrips')
  const claims = useCollection('commuteClaims')
  const income = useCollection('income')
  const items = useCollection('officeReimbursements')
  const expenses = useCollection('expenses')
  // Fixed in this visit: gone at once, so a second tap cannot book it twice.
  const [done, setDone] = useState(() => new Set())

  const all = [passes, trips, claims, income, items, expenses]
  const unready = all.some((c) => c.loading || c.error)
  const rows = useMemo(
    () =>
      unready
        ? []
        : findOldRecords({
            passes: passes.data,
            trips: trips.data,
            claims: claims.data,
            income: income.data,
            items: items.data,
            expenses: expenses.data,
          }).filter((r) => !done.has(r.id)),
    [unready, passes.data, trips.data, claims.data, income.data, items.data, expenses.data, done]
  )

  if (rows.length === 0) return null

  const fix = (row) => {
    try {
      queueOps(user.uid, row.ops, { label: `Fix ${row.name}` })
      setDone((s) => new Set(s).add(row.id))
      toast(`✓ ${row.name} fixed`)
    } catch (err) {
      toast(`⚠️ ${err?.message || 'Could not fix that'} · try again`)
    }
  }

  return (
    <CollapsibleSection
      icon={<Wrench size={16} />}
      title="Fix old records"
      subtitle={`${rows.length} to fix · income looks too high`}
    >
      <p className="text-xs text-gray-500 dark:text-gray-400">
        Download a backup first (Backup, below). Then fix them one by one.
      </p>
      <ul className="space-y-3">
        {rows.map((row) => (
          <li key={row.id} className="space-y-2 rounded-xl border border-gray-200 p-3 dark:border-white/10">
            <p className="text-sm font-medium text-gray-900 dark:text-gray-100">
              {row.kind === 'pass' ? '🎫' : '💼'} {row.name}
              <span className="ml-2 text-xs font-normal text-gray-500 dark:text-gray-400">
                {row.date?.toLocaleDateString()}
              </span>
            </p>
            <ul className="space-y-0.5 text-xs text-gray-600 dark:text-gray-300">
              {row.income < 0 && (
                <li>Income goes down by {formatJPY(-row.income)}. That was your own money coming back.</li>
              )}
              {row.spending > 0 && (
                <li>
                  Spending goes up by {formatJPY(row.spending)}.{' '}
                  {row.kind === 'pass' ? 'The pass was never added.' : 'The office did not pay this part back.'}
                </li>
              )}
              {row.fareCount > 0 ? (
                <li>
                  {row.fareCount} daily fare{row.fareCount === 1 ? '' : 's'} ({formatJPY(row.fareTotal)}) the pass
                  already covered {row.fareCount === 1 ? 'is' : 'are'} removed, so the card you paid with goes up.
                </li>
              ) : (
                <li>Your account balances stay the same.</li>
              )}
            </ul>
            {row.twin && (
              <p className="text-xs text-amber-700 dark:text-amber-300">
                You already have a {formatJPY(row.twin.amount)} expense near that day
                {row.twin.note || row.twin.store ? ` (${row.twin.note || row.twin.store})` : ''}. If that is this pass,
                delete it in History before you fix this.
              </p>
            )}
            <button type="button" onClick={() => fix(row)} className="btn-primary min-h-11 w-full py-2 text-sm">
              Fix this
            </button>
          </li>
        ))}
      </ul>
    </CollapsibleSection>
  )
}
