import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { Pencil } from 'lucide-react'
import { format } from 'date-fns'
import { useAccountBalances } from '../../hooks/useAccountBalances'
import { placeMonth, placeName, unlinked, UNLINKED } from '../../lib/accountView'
import { formatByCountry } from '../../lib/format'
import { ROW_LIMIT } from '../../lib/listWindow'
import EmptyState from '../ui/EmptyState'
import Skeleton from '../ui/Skeleton'

const ICON = { expense: '🧾', income: '💰', transfer: '💸', recharge: '🔋', withdrawal: '🏧', office: '💼', pass: '🎫' }
const iconOf = (r) => ICON[r.kind] || (r.amount >= 0 ? '➕' : '➖')
const day = (d) => format(d, 'EEE d MMM')

// History for ONE place: everything that moved MUFG (or PayPay, or cash) in the
// month, and how its balance got from the start of the month to the end. The
// same rows and rules as the Wallet balance (lib/accountView). `place` is a
// place from historyPlaces, or UNLINKED for the records no balance shows.
export default function AccountMonth({ place, accounts, range, label, onEdit }) {
  const { data, loading } = useAccountBalances()
  const month = useMemo(
    () => (place === UNLINKED ? null : placeMonth(place, { data, accounts, ...range })),
    [place, data, accounts, range]
  )
  const loose = useMemo(() => (place === UNLINKED ? unlinked(data, accounts, range) : null), [place, data, accounts, range])

  if (loading) return <Skeleton className="h-48 w-full" />

  const edit = (r) => {
    const list = r.kind === 'expense' ? data.expenses : r.kind === 'income' ? data.income : null
    const record = r.record || list?.find((x) => `${r.kind === 'expense' ? 'e' : 'i'}-${x.id}` === r.id)
    if (record) onEdit(record, r.kind)
  }

  if (loose) {
    return (
      <>
        <section className="card space-y-1 p-4" aria-label="Not linked to an account">
          <h2 className="text-sm font-semibold text-gray-900 dark:text-gray-100">Not linked to an account</h2>
          <p className="text-xs leading-relaxed text-gray-500 dark:text-gray-400">
            This money moved, but it names no account in your Wallet, so no balance shows it. Tap the pencil and choose
            what paid, or where it landed.
          </p>
        </section>
        {loose.length === 0 ? (
          <EmptyState icon="✅" message={`Everything in ${label} is linked to an account`} />
        ) : (
          <Rows rows={loose} onEdit={edit} detail={(r) => r.why} fmt={(r) => formatByCountry(Math.abs(r.amount), r.country)} />
        )}
      </>
    )
  }

  const name = placeName(place)
  const fmt = (n) => formatByCountry(n, place.country)
  const { rows, moneyIn, moneyOut, start, end } = month
  const known = start !== null
  const adds = known && Math.abs(start + moneyIn - moneyOut - end) < 0.005

  return (
    <>
      <section className="card space-y-3 p-4" aria-label={`${name}, ${label}`}>
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold text-gray-900 dark:text-gray-100">{name}</h2>
          <span className="text-xs text-gray-500 dark:text-gray-400">{label}</span>
        </div>
        <dl className="grid grid-cols-2 gap-2">
          {known && <Figure term="Start" value={fmt(start)} />}
          {known && <Figure term="End" value={fmt(end)} strong />}
          <Figure term="Money in" value={`+${fmt(moneyIn)}`} tone="in" />
          <Figure term="Money out" value={`−${fmt(moneyOut)}`} />
        </dl>
        {adds && (
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {fmt(start)} + {fmt(moneyIn)} − {fmt(moneyOut)} = {fmt(end)}. The same records as your Wallet balance.
          </p>
        )}
        {!known && (
          <p className="text-xs leading-relaxed text-amber-600 dark:text-amber-300">
            {place.kind === 'cash' ? (
              <>
                Cash is checked by counting it. <Link to="/cash" className="font-semibold underline">Count cash</Link>
              </>
            ) : (
              <>
                The app does not know the {name} balance yet, so it cannot show where the month starts and ends. Set it once
                from a screenshot below, or in <Link to="/balances" className="font-semibold underline">Wallet</Link>.
              </>
            )}
          </p>
        )}
        {place.kind !== 'cash' && (
          <Link to="/import" className="btn-ghost flex min-h-11 w-full items-center justify-center text-sm">
            Check it with a {name} screenshot
          </Link>
        )}
      </section>
      {rows.length === 0 ? (
        <EmptyState icon="🗂️" message={`Nothing moved ${name} in ${label}`} />
      ) : (
        <Rows rows={rows} onEdit={edit} detail={(r) => r.detail} fmt={(r) => fmt(Math.abs(r.amount))} />
      )}
    </>
  )
}

function Figure({ term, value, tone, strong }) {
  return (
    <div className="rounded-xl bg-gray-100/80 px-3 py-2 dark:bg-white/[0.04]">
      <dt className="text-xs text-gray-500 dark:text-gray-400">{term}</dt>
      <dd
        className={`text-sm tabular-nums ${strong ? 'font-bold' : 'font-semibold'} ${
          tone === 'in' ? 'text-emerald-600 dark:text-emerald-400' : 'text-gray-900 dark:text-gray-100'
        }`}
      >
        {value}
      </dd>
    </div>
  )
}

function Rows({ rows, onEdit, detail, fmt }) {
  const shown = rows.slice(0, ROW_LIMIT)
  return (
    <>
      <ul className="card divide-y divide-gray-200 px-4 dark:divide-white/5">
        {shown.map((r) => {
          const editable = r.kind === 'expense' || r.kind === 'income'
          const more = detail(r)
          return (
            <li key={r.id} className="flex items-center gap-3 py-2">
              <span aria-hidden="true" className="text-base">
                {iconOf(r)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-gray-900 dark:text-gray-100">{r.label}</span>
                <span className="block truncate text-xs text-gray-500 dark:text-gray-400">
                  {day(r.date)}
                  {more ? ` · ${more}` : ''}
                </span>
              </span>
              <span
                className={`shrink-0 text-sm font-semibold tabular-nums ${
                  r.amount >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-gray-900 dark:text-gray-100'
                }`}
              >
                {r.amount >= 0 ? '+' : '−'}
                {fmt(r)}
              </span>
              {editable ? (
                <button
                  type="button"
                  onClick={() => onEdit(r)}
                  aria-label={`Edit ${r.label}, ${day(r.date)}`}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-gray-400 active:scale-90 touch-manipulation"
                >
                  <Pencil size={14} aria-hidden="true" />
                </button>
              ) : r.kind === 'transfer' ? (
                <Link
                  to="/transfers"
                  aria-label={`Open ${r.label} in Transfers`}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-gray-400"
                >
                  <Pencil size={14} aria-hidden="true" />
                </Link>
              ) : (
                <span className="w-11 shrink-0" aria-hidden="true" />
              )}
            </li>
          )
        })}
      </ul>
      {rows.length > shown.length && (
        <p className="px-1 text-center text-[11px] text-gray-400 dark:text-gray-500">
          Showing the newest {ROW_LIMIT.toLocaleString()}. Pick a month to see the rest.
        </p>
      )}
    </>
  )
}
