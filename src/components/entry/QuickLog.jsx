import { useMemo, useState } from 'react'
import { useQueuedSave } from '../../hooks/useQueuedSave'
import { useCollection } from '../../hooks/useCollection'
import { useToast } from '../../context/ToastContext'
import { CATEGORIES, CATEGORY_ICONS, NON_ACCOUNT_PAYMENT_METHODS, methodCountry } from '../../lib/constants'
import { formatByCountry } from '../../lib/format'
import { loadLastPayment, saveLastPayment } from '../../lib/lastPayment'
import { recordAmount, topAmounts } from '../../lib/quickAmounts'
import { activeTrip } from '../../lib/trips'
import Keypad from './Keypad'

// The one-screen expense log the iPhone Shortcut opens.
//
// Everything is on one screen: amount, category, how you paid and an optional
// note. The payment method you used last is already picked, so a normal entry
// is the amount, one category tap and Save.
//
// Nothing is written until Save is tapped. Saving uses the instant save: the
// screen hands over as soon as the entry is on the phone.
//
// `initial` may carry a note, category or payment method from the link.
export default function QuickLog({ accounts = [], initial = {}, onDone }) {
  const save = useQueuedSave()
  const { toast } = useToast()
  const trips = useCollection('trips')
  const onTrip = activeTrip(trips.data)

  const methods = useMemo(
    () => [...accounts.map((a) => a.label), ...NON_ACCOUNT_PAYMENT_METHODS],
    [accounts]
  )
  const [lastPayment] = useState(() => loadLastPayment())

  const [amount, setAmount] = useState('')
  const [category, setCategory] = useState(initial.category || null)
  const [paymentMethod, setPaymentMethod] = useState(() => {
    if (initial.paymentMethod) return initial.paymentMethod
    return methods.includes(lastPayment?.paymentMethod) ? lastPayment.paymentMethod : null
  })
  // Cash is the one method that can be either currency, so it gets a choice.
  // It starts on whatever your last cash payment was.
  const [cashCountry, setCashCountry] = useState(
    lastPayment?.paymentMethod === 'Cash' && lastPayment?.country === 'IN' ? 'IN' : 'JP'
  )
  const [note, setNote] = useState(initial.note || '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const country =
    methodCountry(paymentMethod) ||
    (paymentMethod === 'Cash' ? cashCountry : accounts.find((a) => a.label === paymentMethod)?.country) ||
    'JP'
  const amountNum = parseFloat(amount || '0')
  const ready = amountNum > 0 && category && paymentMethod

  const handleSave = () => {
    if (!ready) return
    setError('')
    const payload = {
      amount: amountNum,
      category,
      country,
      paymentMethod,
      store: '',
      fromPlace: '',
      toPlace: '',
      note: note.trim(),
      date: new Date(),
      // Same rule as the full form: a running trip claims new spending.
      ...(onTrip ? { tripId: onTrip.id } : {}),
    }
    let queued
    try {
      queued = save([{ op: 'set', name: 'expenses', data: payload }], {
        label: `${formatByCountry(amountNum, country)} · ${category}`,
      })
    } catch (err) {
      setError(err?.message || 'Could not save. Try again.')
      return
    }
    if (!queued) return
    setSaving(true)
    recordAmount(amountNum, country)
    saveLastPayment(paymentMethod, country)
    toast(`✓ ${formatByCountry(amountNum, country)} · ${category} saved`)
    onDone?.()
  }

  const chip = (selected) =>
    `min-h-11 rounded-xl border px-3 py-2 text-sm font-medium transition-transform active:scale-95 touch-manipulation ${
      selected
        ? 'border-indigo-500 bg-indigo-600 text-white dark:bg-indigo-500'
        : 'border-gray-300/60 bg-gray-100 text-gray-800 dark:border-transparent dark:bg-neutral-800 dark:text-gray-100'
    }`

  return (
    <div className="mx-auto max-w-md space-y-5">
      <h1 className="text-lg font-bold text-gray-900 dark:text-gray-100">Quick log</h1>

      <Keypad
        value={amount}
        onChange={setAmount}
        onNext={() => {}}
        quickAmounts={topAmounts(3, country)}
        country={country}
        showNext={false}
      />

      <section aria-label="Category">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Category</p>
        <div className="grid grid-cols-3 gap-2">
          {CATEGORIES.map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={category === c}
              onClick={() => setCategory(c)}
              className={chip(category === c)}
            >
              {CATEGORY_ICONS[c]} {c}
            </button>
          ))}
        </div>
      </section>

      <section aria-label="Paid with">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Paid with</p>
        <div className="flex flex-wrap gap-2">
          {methods.map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={paymentMethod === m}
              onClick={() => setPaymentMethod(m)}
              className={chip(paymentMethod === m)}
            >
              {m}
            </button>
          ))}
        </div>
        {paymentMethod === 'Cash' && (
          <div className="mt-2 flex gap-2" role="group" aria-label="Cash currency">
            {[
              ['JP', '🇯🇵 Yen'],
              ['IN', '🇮🇳 Rupees'],
            ].map(([code, label]) => (
              <button
                key={code}
                type="button"
                aria-pressed={cashCountry === code}
                onClick={() => setCashCountry(code)}
                className={chip(cashCountry === code)}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </section>

      <label className="block">
        <span className="mb-2 block text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
          Note (optional)
        </span>
        <input
          type="text"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="e.g. lunch"
          maxLength={200}
          className="input"
        />
      </label>

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      <button
        type="button"
        disabled={!ready || saving}
        onClick={handleSave}
        className="btn-primary w-full py-3.5 text-sm"
      >
        {saving
          ? 'Saving…'
          : ready
            ? `Save ${formatByCountry(amountNum, country)} · ${category}`
            : !(amountNum > 0)
              ? 'Enter an amount'
              : !category
                ? 'Pick a category'
                : 'Pick how you paid'}
      </button>
    </div>
  )
}
