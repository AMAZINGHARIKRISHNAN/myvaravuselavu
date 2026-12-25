import { useState } from 'react'
import { useQueuedSave } from '../../hooks/useQueuedSave'
import { useSettings } from '../../hooks/useSettings'
import { useToast } from '../../context/ToastContext'
import { toDateInputValue, dateFromInput, formatByCountry } from '../../lib/format'
import { countryForAccount } from '../../lib/money'
import BottomSheet from '../ui/BottomSheet'

export default function IncomeForm({ onClose, initial, initialDate }) {
  const save = useQueuedSave()
  const { settings } = useSettings()
  const accounts = settings?.accounts || []
  const { toast } = useToast()
  const [amount, setAmount] = useState(initial?.amount ?? '')
  const [source, setSource] = useState(initial?.source ?? 'Salary')
  // Default to a real account: income with no account named moves no balance at
  // all, which silently looks like "my salary didn't show up".
  //
  // Null until a choice is made, and the default worked out on every render:
  // settings are still loading on the first one, so a default read once then
  // was always "none" and new income saved with account: null.
  const [accountChoice, setAccount] = useState(initial?.id ? (initial.account ?? '') : (initial?.account ?? null))
  const defaultAccount = accounts.find((a) => (a.country || 'JP') === 'JP')?.label ?? ''
  const account = accountChoice ?? defaultAccount
  const country = countryForAccount(accounts, account)
  const [gross, setGross] = useState(initial?.gross ?? '')
  const [net, setNet] = useState(initial?.net ?? '')
  const [note, setNote] = useState(initial?.note ?? '')
  const [date, setDate] = useState(toDateInputValue(initial?.date ?? initialDate))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const handleSubmit = (e) => {
    e.preventDefault()
    const amountNum = parseFloat(amount)
    if (!Number.isFinite(amountNum) || amountNum <= 0) {
      setError('Enter an amount above zero.')
      return
    }
    // Same day as before keeps the exact original time; see dateFromInput.
    const when = dateFromInput(date, initial?.id ? initial.date : null)
    if (!when) {
      setError('Pick the date it arrived.')
      return
    }
    setError('')
    try {
      const payload = {
        amount: amountNum,
        source,
        gross: gross ? parseFloat(gross) : null,
        net: net ? parseFloat(net) : null,
        note,
        account: account || null,
        // Which money this is: an Indian account receives rupees, everything
        // else yen. Without it every total would have to guess.
        country,
        date: when,
      }
      const shown = formatByCountry(payload.amount, country)
      // Closes once the write is on the phone; the upload finishes later.
      const queued = save(
        [
          initial?.id
            ? { op: 'update', name: 'income', id: initial.id, data: payload }
            : { op: 'set', name: 'income', data: payload },
        ],
        { label: `${shown} income` }
      )
      if (!queued) return
      setSaving(true)
      toast(`✓ Income of ${shown} saved`)
      onClose()
    } catch {
      setError('Could not save. Try again.')
    }
  }

  return (
    <BottomSheet
      as="form"
      onSubmit={handleSubmit}
      onClose={onClose}
      title={initial ? 'Edit income' : 'Add income'}
    >
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      <div className="grid grid-cols-2 gap-3">
        <Field label={`Amount (${country === 'IN' ? 'INR' : 'JPY'})`}>
          <input type="number" step="any" required value={amount} onChange={(e) => setAmount(e.target.value)} className="input" />
        </Field>
        <Field label="Source">
          <input value={source} onChange={(e) => setSource(e.target.value)} className="input" />
        </Field>
        <Field label="Gross">
          <input type="number" step="any" value={gross} onChange={(e) => setGross(e.target.value)} className="input" />
        </Field>
        <Field label="Net">
          <input type="number" step="any" value={net} onChange={(e) => setNet(e.target.value)} className="input" />
        </Field>
        <Field label="Date">
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="input" />
        </Field>
        <Field label="Deposited to (for balances)">
          <select value={account} onChange={(e) => setAccount(e.target.value)} className="input">
            <option value="">— none —</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.label}>
                {a.label}
              </option>
            ))}
            {/* Money handed to you in notes — adds to your counted cash. */}
            <option value="Cash">💵 Cash (in hand)</option>
          </select>
        </Field>
      </div>
      {!account && (
        <p className="text-[11px] text-amber-600 dark:text-amber-400">
          With no account picked this counts as income but moves no balance — pick where it landed
          if you want it to show up there.
        </p>
      )}
      <Field label="Note">
        <input value={note} onChange={(e) => setNote(e.target.value)} className="input" />
      </Field>

      <button type="submit" disabled={saving} className="btn-primary w-full py-3 text-sm">
        {saving ? 'Saving…' : 'Save income'}
      </button>
    </BottomSheet>
  )
}

function Field({ label, children }) {
  return (
    <label className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
      {label}
      {children}
    </label>
  )
}
