import { useState } from 'react'
import { useQueuedSave } from '../../hooks/useQueuedSave'
import { useSettings } from '../../hooks/useSettings'
import { useToast } from '../../context/ToastContext'
import { categoryForMerchant } from '../../lib/stores'
import { loadLastPayment } from '../../lib/lastPayment'
import { toDateInputValue, dateFromInput, formatByCountry } from '../../lib/format'
import BottomSheet from '../ui/BottomSheet'

// Logs an item bought on a friend's behalf. Four money fields:
//   cost     — what the item costs you (you have to give)
//   paid     — what you've actually paid so far (blank = full cost)
//   due      — what the friend should give you back (blank = cost, no markup)
//   received — what the friend has given you so far
export default function FriendPurchaseForm({ onClose, initial, friendNames = [] }) {
  const save = useQueuedSave()
  const { settings } = useSettings()
  const { toast } = useToast()
  const [item, setItem] = useState(initial?.item ?? '')
  const [friend, setFriend] = useState(initial?.friend ?? '')
  const [country, setCountry] = useState(initial?.country ?? 'JP')
  const [cost, setCost] = useState(initial?.cost ?? '')
  const [paid, setPaid] = useState(initial?.paid ?? '')
  const [due, setDue] = useState(initial?.due ?? '')
  const [received, setReceived] = useState(initial?.received ?? '')
  const [date, setDate] = useState(toDateInputValue(initial?.date))
  const [note, setNote] = useState(initial?.note ?? '')
  // WHERE THE MONEY CAME FROM. Without this the ledger was one-sided: a
  // repayment credited an account, but nothing ever debited one when the money
  // went out, so collecting raised a balance from money that never left.
  // Blank is still allowed and still means "not tracked" — the same honest
  // answer the repayment side offers — but it is now a choice rather than the
  // only possibility.
  // Starts on the card you used last, the same way the entry sheet does. The
  // default matters more than the field: leaving it blank meant anyone who did
  // not notice the new question kept the old, one-sided behaviour, which is the
  // very thing this was added to stop. "Not tracked" stays one tap away.
  const [paidFrom, setPaidFrom] = useState(
    () => (initial?.id ? '' : loadLastPayment()?.paymentMethod || '')
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const costNum = parseFloat(cost) || 0
  const dueNum = due === '' ? costNum : parseFloat(due) || 0
  // Projected profit/loss = what they'll give back minus what actually left
  // your pocket (paid, which defaults to the full cost when blank).
  const paidNum = paid === '' ? costNum : parseFloat(paid) || 0
  const markup = dueNum - paidNum

  // Only the accounts that hold this currency, plus cash — the same list the
  // repayment side offers, for the same reason: funding a yen purchase from an
  // Indian account would invent money out of the exchange rate.
  const sourceOptions = [
    ...(settings?.accounts || [])
      .filter((a) => (a.country || 'JP') === country)
      .map((a) => a.label),
    'Cash',
  ]

  // Switching the currency drops a source that cannot hold it, rather than
  // leaving a yen account selected under a rupee total. Derived instead of
  // stored, so the two can never disagree.
  const source = sourceOptions.includes(paidFrom) ? paidFrom : ''

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!item.trim() || !friend.trim()) {
      setError('Item and friend name are required.')
      return
    }
    if (!(costNum > 0)) {
      setError('Enter what it cost, above zero.')
      return
    }
    // Blank means "the same as the cost" / "nothing yet"; a typed figure must
    // be a real, non-negative amount.
    const receivedNum = parseFloat(received) || 0
    if ([paidNum, dueNum, receivedNum].some((v) => !Number.isFinite(v) || v < 0)) {
      setError('Amounts can’t be negative.')
      return
    }
    // Same day as before keeps the exact original time; see dateFromInput.
    const when = dateFromInput(date, initial?.id ? initial.date : null)
    if (!when) {
      setError('Pick the date you bought it.')
      return
    }

    setError('')
    try {
      const payload = {
        item: item.trim(),
        friend: friend.trim(),
        country,
        cost: costNum,
        paid: paidNum,
        due: dueNum,
        received: receivedNum,
        date: when,
        note,
      }
      let ops
      if (initial?.id) {
        ops = [{ op: 'update', name: 'friendPurchases', id: initial.id, data: payload }]
      } else if (source && payload.paid > 0) {
        // Only when money actually left: "paid so far: 0" with a card still
        // selected used to write a ¥0 expense against it.
        // ONE commit for both. The expense is what takes the money out of the
        // account; the friend row is what says it is coming back. Writing them
        // separately would leave a debt with no payment behind it — exactly
        // the state this field exists to stop creating.
        ops = [
          {
            op: 'set',
            name: 'expenses',
            data: {
              amount: payload.paid,
              category: categoryForMerchant(payload.item) || 'Other',
              country: payload.country,
              paymentMethod: source,
              store: '',
              note: `For ${payload.friend}${payload.item ? ` · ${payload.item}` : ''}`,
              date: payload.date,
              fromPlace: '',
              toPlace: '',
            },
          },
          {
            op: 'set',
            name: 'friendPurchases',
            data: (ids) => ({ ...payload, expenseId: ids[0] }),
          },
        ]
      } else {
        ops = [{ op: 'set', name: 'friendPurchases', data: payload }]
      }
      // Closes once the write is on the phone; the upload finishes later.
      const queued = save(ops, { label: `${item.trim()} for ${friend.trim()}` })
      if (!queued) return
      setSaving(true)
      toast(`✓ ${item.trim()} for ${friend.trim()} saved`)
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
      title={initial ? 'Edit friend purchase' : 'Bought for a friend'}
    >
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      <Field label="What did you buy?">
        <input
          value={item}
          onChange={(e) => setItem(e.target.value)}
          placeholder="e.g. Headphones"
          required
          className="input"
        />
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field label="For which friend?">
          <input
            value={friend}
            onChange={(e) => setFriend(e.target.value)}
            list="friend-names"
            placeholder="Name"
            required
            className="input"
          />
          <datalist id="friend-names">
            {friendNames.map((f) => (
              <option key={f} value={f} />
            ))}
          </datalist>
        </Field>
        <Field label="Currency">
          <select value={country} onChange={(e) => setCountry(e.target.value)} className="input">
            <option value="JP">¥ JPY</option>
            <option value="IN">₹ INR</option>
          </select>
        </Field>
        <Field label="Your cost (you have to give)">
          <input
            type="number"
            step="any"
            required
            value={cost}
            onChange={(e) => setCost(e.target.value)}
            className="input"
          />
        </Field>
        <Field label="You've paid so far (blank = full)">
          <input
            type="number"
            step="any"
            placeholder="= cost"
            value={paid}
            onChange={(e) => setPaid(e.target.value)}
            className="input"
          />
        </Field>
        <Field label="Friend owes you (blank = cost)">
          <input
            type="number"
            step="any"
            placeholder="= cost"
            value={due}
            onChange={(e) => setDue(e.target.value)}
            className="input"
          />
        </Field>
        <Field label="Friend paid so far">
          <input
            type="number"
            step="any"
            placeholder="0"
            value={received}
            onChange={(e) => setReceived(e.target.value)}
            className="input"
          />
        </Field>
        <Field label="Date">
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="input" />
        </Field>
        <Field label="Note">
          <input value={note} onChange={(e) => setNote(e.target.value)} className="input" />
        </Field>
      </div>

      {/* The other half of the ledger. A repayment already says where the money
          landed; this says where it came from, so the two sides can cancel. */}
      {!initial?.id && (
        <div className="space-y-1.5">
          <p className="text-xs text-gray-500 dark:text-gray-400">Where did the money come from?</p>
          <div className="flex flex-wrap gap-2">
            {[...sourceOptions, ''].map((label) => (
              <button
                key={label || 'none'}
                type="button"
                onClick={() => setPaidFrom(label)}
                className={`min-h-9 rounded-full px-3.5 text-xs font-semibold transition-all active:scale-95 touch-manipulation ${
                  source === label
                    ? 'bg-indigo-600 text-white dark:bg-indigo-500'
                    : 'border border-gray-200 bg-gray-100/80 text-gray-700 dark:border-transparent dark:bg-neutral-800/50 dark:text-gray-300'
                }`}
              >
                {label || 'Not tracked'}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-gray-500 dark:text-gray-400">
            {source && paidNum > 0
              ? `Logs ${formatByCountry(paidNum, country)} out of ${source} as well, so collecting it back cancels out.`
              : 'Nothing will be taken out of any account — only the debt is recorded.'}
          </p>
        </div>
      )}

      {costNum > 0 && markup !== 0 && (
        <p
          className={`text-xs font-medium ${
            markup > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500 dark:text-red-400'
          }`}
        >
          {markup > 0
            ? `You'll make ${formatByCountry(markup, country)} on this when settled 🟢`
            : `You're covering ${formatByCountry(Math.abs(markup), country)} of this yourself`}
        </p>
      )}

      <button type="submit" disabled={saving} className="btn-primary w-full py-3 text-sm">
        {saving ? 'Saving…' : 'Save purchase'}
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
