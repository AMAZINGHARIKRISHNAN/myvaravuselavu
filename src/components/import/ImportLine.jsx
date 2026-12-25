import { useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { format } from 'date-fns'
import { CATEGORIES, CATEGORY_ICONS } from '../../lib/constants'
import { keyToDate } from '../../lib/commuteMode'
import { formatByCountry } from '../../lib/format'
import { KINDS, isPayPay, kindsFor, moveChoices } from '../../lib/statementPlan'

const KIND_LABEL = (line) => KINDS.find((k) => k.key === line.kind && k.dir === line.dir)?.label || ''

// What will be saved, in a few words.
function whatItIs(line) {
  if (line.kind === 'spent') {
    return line.points > 0 ? `${line.category} · ${line.points.toLocaleString()} pt in PayPay Points` : line.category
  }
  if (line.kind === 'refund') return 'Money back'
  if (line.kind === 'bill') return line.billLabel || 'House bill'
  if (line.kind === 'move') {
    const other = line.other || 'another account'
    return line.dir === 'out' ? `Moved to ${other}` : line.other ? `Moved from ${other}` : 'Top-up'
  }
  return KIND_LABEL(line)
}

function titleOf(line) {
  if (line.shop) return line.shop
  if (line.kind !== 'spent') return whatItIs(line)
  if (line.from && line.to) return `${line.from} → ${line.to}`
  return line.type === 'ride' ? 'Train or bus' : 'Shop name not shown'
}

const Chip = ({ on, children, ...props }) => (
  <button
    type="button"
    aria-pressed={on}
    className={`min-h-10 rounded-full px-3.5 text-xs font-semibold transition-transform active:scale-95 touch-manipulation ${
      on ? 'bg-indigo-600 text-white' : 'bg-white/5 text-gray-300'
    }`}
    {...props}
  >
    {children}
  </button>
)

// One line of a history: a tick to add it, and everything about it one tap away.
export default function ImportLine({ line, place, accounts, onEdit }) {
  const [open, setOpen] = useState(false)
  const title = titleOf(line)
  const fixed = line.status === 'skip' || line.status === 'paired' || line.status === 'saved'
  const day = line.date ? format(keyToDate(line.date), 'd MMM') : 'No date'
  // With no account chosen the group says so once, above its lines.
  const warning = line.problem && place && line.status !== 'skip' ? line.problem : line.reason
  const what = whatItIs(line)
  const id = `imp-${line.id}`
  const isPoints = line.kind === 'points'
  const amount = isPoints ? `${line.amount.toLocaleString()} pt` : formatByCountry(line.amount, line.country)
  const paypay = isPayPay(place?.label) && line.country === 'JP'

  return (
    <li className="py-1">
      <div className="flex items-center gap-1">
        {!fixed && (
          <button
            type="button"
            role="checkbox"
            aria-checked={line.pick && !line.problem}
            aria-label={`Add ${title}, ${amount}, ${day}`}
            onClick={() => (line.problem ? setOpen(true) : onEdit({ pick: !line.pick }))}
            className="flex h-11 w-11 shrink-0 items-center justify-center touch-manipulation"
          >
            <span
              className={`flex h-6 w-6 items-center justify-center rounded-lg border-2 ${
                line.pick && !line.problem ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-gray-600'
              }`}
            >
              {line.pick && !line.problem && <Check size={15} strokeWidth={3} aria-hidden="true" />}
            </span>
          </button>
        )}
        <button
          type="button"
          aria-expanded={open}
          disabled={line.status === 'saved' || line.status === 'paired'}
          onClick={() => setOpen((o) => !o)}
          className="flex min-h-12 min-w-0 flex-1 items-center gap-2 text-left touch-manipulation"
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium text-gray-100">{title}</span>
            <span className="block truncate text-xs text-gray-400">
              {day} · {what === title ? line.text || what : what}
            </span>
          </span>
          <span
            className={`shrink-0 text-sm font-semibold tabular-nums ${
              line.dir === 'in' ? 'text-emerald-400' : 'text-gray-100'
            }`}
          >
            {line.dir === 'in' ? '+' : '−'}
            {amount}
          </span>
          <ChevronDown
            size={14}
            aria-hidden="true"
            className={`shrink-0 text-gray-500 transition-transform ${open ? 'rotate-180' : ''} ${
              line.status === 'saved' || line.status === 'paired' ? 'invisible' : ''
            }`}
          />
        </button>
      </div>
      {warning && (
        <p className={`pb-1 text-xs ${fixed ? '' : 'pl-12'} ${line.status === 'logged' || fixed ? 'text-gray-400' : 'text-amber-300'}`}>
          {warning}
        </p>
      )}

      {open && (
        <div className="mb-2 mt-1 space-y-3 rounded-xl bg-white/[0.04] p-3">
          <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Direction">
            {[['out', 'Money out'], ['in', 'Money in']].map(([dir, label]) => (
              <Chip key={dir} on={line.dir === dir} onClick={() => onEdit({ dir, kind: undefined, other: undefined })}>
                {label}
              </Chip>
            ))}
          </div>

          {kindsFor(line.dir, place).length > 1 && (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="What it was">
              {kindsFor(line.dir, place).map((k) => (
                <Chip key={k.key} on={line.kind === k.key} onClick={() => onEdit({ kind: k.key })}>
                  {k.label}
                </Chip>
              ))}
            </div>
          )}

          {line.kind === 'move' && (
            <label className="block space-y-1 text-xs text-gray-400" htmlFor={`${id}-other`}>
              <span>{line.dir === 'out' ? 'Where did it go?' : 'Where did it come from?'}</span>
              <select
                id={`${id}-other`}
                className="input"
                value={line.other}
                onChange={(e) => onEdit({ other: e.target.value })}
              >
                <option value="">{place?.kind === 'card' ? 'Not from my accounts' : 'Choose…'}</option>
                {moveChoices(accounts, place).map((label) => (
                  <option key={label}>{label}</option>
                ))}
              </select>
            </label>
          )}

          {line.kind === 'spent' && line.dir === 'out' && paypay && (
            <div className="space-y-1">
              <label className="block space-y-1 text-xs text-gray-400" htmlFor={`${id}-points`}>
                <span>Paid with PayPay Points (pt)</span>
                <AmountInput
                  id={`${id}-points`}
                  amount={line.points || 0}
                  allowZero
                  onAmount={(points) => onEdit({ points: Math.min(points, line.amount) })}
                />
              </label>
              <p className="text-xs text-gray-500">The payment’s details in PayPay show it. Only the yen part counts as spending.</p>
            </div>
          )}

          {line.kind === 'spent' && (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Category">
              {[...new Set([...CATEGORIES, line.category])].map((c) => (
                <Chip key={c} on={line.category === c} onClick={() => onEdit({ category: c })}>
                  {CATEGORY_ICONS[c]} {c}
                </Chip>
              ))}
            </div>
          )}

          <label className="block space-y-1 text-xs text-gray-400" htmlFor={`${id}-shop`}>
            <span>Name</span>
            <input
              id={`${id}-shop`}
              className="input"
              value={line.shop}
              maxLength={60}
              onChange={(e) => onEdit({ shop: e.target.value })}
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block min-w-0 space-y-1 text-xs text-gray-400" htmlFor={`${id}-amount`}>
              <span>{isPoints ? 'Points' : `Amount (${line.country === 'IN' ? '₹' : '¥'})`}</span>
              <AmountInput id={`${id}-amount`} amount={line.amount} decimals={line.country === 'IN'} onAmount={(amount) => onEdit({ amount })} />
            </label>
            <label className="block min-w-0 space-y-1 text-xs text-gray-400" htmlFor={`${id}-date`}>
              <span>Date</span>
              <input
                id={`${id}-date`}
                type="date"
                className="input min-w-0"
                max={format(new Date(), 'yyyy-MM-dd')}
                value={line.date || ''}
                onChange={(e) => onEdit({ date: e.target.value })}
              />
            </label>
          </div>
          {line.text && <p className="text-xs text-gray-500">On the picture: {line.text}</p>}
        </div>
      )}
    </li>
  )
}

// Holds what is being typed, so the box can be empty for a moment. The line
// keeps its last real amount until there is a new one.
function AmountInput({ id, amount, decimals, allowZero, onAmount }) {
  const [typed, setTyped] = useState(String(amount))
  return (
    <input
      id={id}
      inputMode={decimals ? 'decimal' : 'numeric'}
      className="input tabular-nums"
      value={typed}
      onChange={(e) => {
        const clean = e.target.value.replace(decimals ? /[^\d.]/g : /\D/g, '')
        const typed = (decimals ? clean.match(/^\d{0,9}(\.\d{0,2})?/)[0] : clean).slice(0, 12)
        setTyped(typed)
        if (allowZero) onAmount(Number(typed) || 0)
        else if (Number(typed) > 0) onAmount(Number(typed))
      }}
      onBlur={() => setTyped(String(amount))}
    />
  )
}
