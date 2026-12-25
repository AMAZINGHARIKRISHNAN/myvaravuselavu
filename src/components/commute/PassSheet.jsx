import { useState } from 'react'
import { useSettings } from '../../hooks/useSettings'
import { formatJPY, toDateInputValue, parseDateInput } from '../../lib/format'
import { fundingSources } from '../../lib/money'
import BottomSheet from '../ui/BottomSheet'
import SourcePills from './SourcePills'

const paymentSources = (settings) => fundingSources(settings?.accounts, 'JP')

export default function PassSheet({ fare, onAdd, onClose }) {
  const { settings } = useSettings()
  const sources = paymentSources(settings)
  const today = new Date()
  const monthEnd = new Date(today.getFullYear(), today.getMonth() + 1, 0)
  const [label, setLabel] = useState(
    `${today.toLocaleString('en', { month: 'long' })} commuter pass`
  )
  const [cost, setCost] = useState('')
  const [paidFrom, setPaidFrom] = useState(sources[sources.length > 1 ? 1 : 0]) // a bank account if set up, else Cash
  const [startDate, setStartDate] = useState(toDateInputValue(today))
  const [endDate, setEndDate] = useState(toDateInputValue(monthEnd))
  const [dailyRate, setDailyRate] = useState(String(fare))
  // Refundable card deposit — you get it back when you hand the card in.
  const [hasDeposit, setHasDeposit] = useState(false)
  const [deposit, setDeposit] = useState('500')
  const [depositPaidFrom, setDepositPaidFrom] = useState('Cash')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const costNum = parseFloat(cost) || 0
  const rateNum = parseFloat(dailyRate) || 0
  const depositNum = hasDeposit ? parseFloat(deposit) || 0 : 0
  const breakEven = rateNum > 0 ? Math.ceil(costNum / rateNum) : null

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!label.trim() || costNum <= 0) {
      setError('Name the pass and what it cost.')
      return
    }
    if (!parseDateInput(startDate)) {
      setError('Pick the day the pass starts.')
      return
    }
    setSaving(true)
    setError('')
    try {
      await onAdd({
        label: label.trim(),
        cost: costNum,
        paidFrom, // where the pass/recharge money came from
        dailyRate: rateNum,
        deposit: depositNum, // 0 = no card deposit
        depositPaidFrom: depositNum > 0 ? depositPaidFrom : null,
        depositRefunded: false,
        startDate: parseDateInput(startDate),
        endDate: endDate ? parseDateInput(endDate) : null,
        date: parseDateInput(startDate), // sorts with everything else
      })
      onClose()
    } catch {
      setError('Could not save. Try again.')
      setSaving(false)
    }
  }

  return (
    <BottomSheet as="form" onSubmit={handleSubmit} onClose={onClose} title="Commuter pass">
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      <label className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
        Name
        <input value={label} onChange={(e) => setLabel(e.target.value)} required className="input" />
      </label>

      <div className="grid grid-cols-2 gap-3">
        <label className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
          Pass cost (¥)
          <input
            type="number"
            step="any"
            required
            autoFocus
            value={cost}
            onChange={(e) => setCost(e.target.value)}
            className="input"
          />
        </label>
        <label className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
          Office pays per day (¥)
          <input
            type="number"
            step="any"
            value={dailyRate}
            onChange={(e) => setDailyRate(e.target.value)}
            className="input"
          />
        </label>
      </div>

      <div className="space-y-1.5">
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Paid for the pass with (that balance goes down by {formatJPY(costNum)})
        </p>
        <SourcePills value={paidFrom} onChange={setPaidFrom} sources={sources} />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <label className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
          Valid from
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="input"
          />
        </label>
        <label className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
          Valid until
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="input"
          />
        </label>
      </div>

      {/* Refundable card deposit: often a separate ¥500 you paid in cash for
          the physical card, returned when you hand the card back. */}
      <div className="rounded-xl border border-gray-200 p-3 space-y-2.5 dark:border-neutral-700">
        <label className="flex items-center gap-2.5 text-sm text-gray-700 dark:text-gray-200">
          <input
            type="checkbox"
            checked={hasDeposit}
            onChange={(e) => setHasDeposit(e.target.checked)}
            className="h-5 w-5 rounded accent-indigo-600"
          />
          🎟️ There's a refundable card deposit
        </label>
        {hasDeposit && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
                Deposit (¥)
                <input
                  type="number"
                  step="any"
                  value={deposit}
                  onChange={(e) => setDeposit(e.target.value)}
                  className="input"
                />
              </label>
            </div>
            <div className="space-y-1.5">
              <p className="text-xs text-gray-500 dark:text-gray-400">Deposit paid with</p>
              <SourcePills
                value={depositPaidFrom}
                onChange={setDepositPaidFrom}
                sources={sources}
              />
            </div>
            <p className="text-[11px] text-gray-400 dark:text-gray-500">
              Comes off {depositPaidFrom === 'Cash' ? 'your cash' : depositPaidFrom} now, and you
              get it back when you return the card — mark it returned then and the balance restores
              itself.
            </p>
          </>
        )}
      </div>

      {breakEven !== null && costNum > 0 && (
        <p className="rounded-xl bg-gray-100/80 p-3 text-xs text-gray-600 dark:bg-neutral-800/50 dark:text-gray-300">
          Commute <span className="font-semibold">{breakEven} days</span> and the pass has paid for
          itself. Every day after that, the {formatJPY(rateNum)} the office reimburses is pure
          profit — counted from the days you already log here.
        </p>
      )}

      <button type="submit" disabled={saving} className="btn-primary min-h-12 w-full text-sm">
        {saving ? 'Saving…' : 'Add pass'}
      </button>
    </BottomSheet>
  )
}
