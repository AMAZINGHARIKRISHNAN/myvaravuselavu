import { useState } from 'react'
import { useSettings } from '../../hooks/useSettings'
import { useToast } from '../../context/ToastContext'
import { formatJPY, toDateInputValue, parseDateInput } from '../../lib/format'
import { fundingSources } from '../../lib/money'
import BottomSheet from '../ui/BottomSheet'


const paymentSources = (settings) => fundingSources(settings?.accounts, 'JP')

export default function RechargeSheet({ onAdd, onClose }) {
  const { toast } = useToast()
  const { settings } = useSettings()
  const sources = paymentSources(settings)
  const [amount, setAmount] = useState('')
  const [paidFrom, setPaidFrom] = useState('Cash')
  const [date, setDate] = useState(toDateInputValue())
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const handleSubmit = async (e) => {
    e.preventDefault()
    const amountNum = parseFloat(amount) || 0
    if (amountNum <= 0) {
      setError('Enter the recharge amount.')
      return
    }
    if (!parseDateInput(date)) {
      setError('Pick a date.')
      return
    }
    setSaving(true)
    setError('')
    try {
      await onAdd({
        card: 'Pasmo',
        amount: amountNum,
        // 'Cash' is kept so the cash count knows those notes left your pocket;
        // it matches no account label, so no bank balance moves.
        paidFrom,
        date: parseDateInput(date),
        note: note.trim(),
      })
      toast(`💳 ${formatJPY(amountNum)} loaded onto Pasmo`)
      onClose()
    } catch {
      setError('Could not save. Try again.')
      setSaving(false)
    }
  }

  return (
    <BottomSheet as="form" onSubmit={handleSubmit} onClose={onClose} title="Recharge Pasmo">
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {[1000, 2000, 3000, 5000, 10000].map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => setAmount(String(v))}
            className={`rounded-full px-3.5 py-2 text-xs font-semibold transition-all active:scale-95 touch-manipulation ${
              parseFloat(amount) === v
                ? 'bg-indigo-600 text-white dark:bg-indigo-500'
                : 'border border-gray-200 bg-gray-100/80 text-gray-700 dark:border-transparent dark:bg-neutral-800/50 dark:text-gray-300'
            }`}
          >
            {formatJPY(v)}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
          Amount (¥)
          <input type="number" step="any" required autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} className="input" />
        </label>
        <label className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
          Date
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="input" />
        </label>
      </div>
      <div className="space-y-1 text-xs text-gray-500 dark:text-gray-400">
        <p>Paid from (that account's balance goes down)</p>
        <div className="flex flex-wrap gap-2">
          {sources.map((label) => (
            <button
              key={label}
              type="button"
              onClick={() => setPaidFrom(label)}
              className={`rounded-full px-3.5 py-2 text-xs font-semibold transition-all active:scale-95 touch-manipulation ${
                paidFrom === label
                  ? 'bg-indigo-600 text-white dark:bg-indigo-500'
                  : 'border border-gray-200 bg-gray-100/80 text-gray-700 dark:border-transparent dark:bg-neutral-800/50 dark:text-gray-300'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <label className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
        Note (optional — e.g. station machine)
        <input value={note} onChange={(e) => setNote(e.target.value)} className="input" />
      </label>
      <p className="text-[11px] text-gray-400 dark:text-gray-500">
        Money moves {paidFrom === 'Cash' ? 'from cash' : `out of ${paidFrom}`} onto the card. Your
        Pasmo purchases already count as spending, so the top-up itself is never double-counted.
      </p>
      <button type="submit" disabled={saving} className="btn-primary w-full py-3 text-sm">
        {saving ? 'Saving…' : 'Add recharge'}
      </button>
    </BottomSheet>
  )
}
