import { useEffect, useState } from 'react'
import { Copy, Eye, EyeOff } from 'lucide-react'
import { useToast } from '../../context/ToastContext'
import { REVEAL_MS, copyForAWhile, masked } from '../../lib/tax/taxSession'

const FIELDS = [
  ['holder', 'Account holder'],
  ['bank', 'Bank'],
  ['branch', 'Branch'],
  ['ifsc', 'IFSC'],
  ['number', 'Account number'],
  ['type', 'Account type'],
  ['notes', 'Notes'],
]

// A person's bank details, opened from the vault. The account number shows
// only its last 4 digits until "Show", and hides again after 30 seconds.
// Copy puts one field on the clipboard and clears it after 30 seconds.
export default function BankDetails({ bank, name }) {
  const { toast } = useToast()
  const [shown, setShown] = useState(false)

  useEffect(() => {
    if (!shown) return undefined
    const timer = setTimeout(() => setShown(false), REVEAL_MS)
    return () => clearTimeout(timer)
  }, [shown])

  if (!bank) return <p className="text-[11px] text-gray-500 dark:text-gray-400">No bank details saved. Add them with Edit.</p>

  const copy = (field, value) => {
    if (!globalThis.navigator?.clipboard?.writeText) {
      toast('Copying is not available here.')
      return
    }
    copyForAWhile(value).catch(() => toast('Could not copy.'))
    toast(`${field} copied. It is cleared from the clipboard in 30 seconds.`)
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Bank details</p>
        <button
          type="button"
          onClick={() => setShown((s) => !s)}
          aria-label={shown ? `Hide ${name}'s account number` : `Show ${name}'s account number`}
          className="flex min-h-9 items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-indigo-700 dark:text-indigo-300"
        >
          {shown ? <EyeOff size={13} /> : <Eye size={13} />} {shown ? 'Hide' : 'Show'}
        </button>
      </div>
      <dl className="divide-y divide-gray-200 rounded-xl border border-gray-200 dark:divide-white/10 dark:border-white/10">
        {FIELDS.filter(([key]) => bank[key]).map(([key, label]) => (
          <div key={key} className="flex items-center justify-between gap-2 px-3 py-1.5">
            <div className="min-w-0">
              <dt className="text-[10px] text-gray-500 dark:text-gray-400">{label}</dt>
              <dd className="break-all font-mono text-xs text-gray-900 dark:text-gray-100">
                {key === 'number' && !shown ? masked(bank.number) : bank[key]}
              </dd>
            </div>
            <button type="button" onClick={() => copy(label, bank[key])} aria-label={`Copy ${label}`} className="flex min-h-9 shrink-0 items-center gap-1 rounded-lg px-2 text-[11px] text-gray-600 dark:text-gray-300">
              <Copy size={13} /> Copy
            </button>
          </div>
        ))}
      </dl>
    </div>
  )
}
