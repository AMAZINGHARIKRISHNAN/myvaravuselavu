import { useMemo, useState } from 'react'
import { ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts'
import { ChevronRight, CloudSun, Pencil } from 'lucide-react'
import { KIND_LABEL } from '../../lib/billRead'
import { chartTheme, HOUSE_COLORS } from '../../lib/chartTheme'
import { formatJPY } from '../../lib/format'
import { billStats, periodWeather, predictNext, whySentences } from '../../lib/houseCosts'
import BottomSheet from '../ui/BottomSheet'
import { KIND_ICON } from './kindIcons'

const yen = (n) => formatJPY(Math.round(n || 0))
const signed = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${yen(Math.abs(n))}`
const day = (iso) =>
  iso ? new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '—'
const span = (b) => `${day(b.utility.from)} – ${day(b.utility.to)}`
const amountOf = (v, digits = 1) => (Number.isFinite(v) ? Number(v.toFixed(digits)).toLocaleString('en-US') : '—')
// Small daily figures (1.05 m³) need the extra digit; 11.8 kWh does not.
const daily = (v) => amountOf(v, v < 10 ? 2 : 1)
const article = (word) => (/^[aeiou]/i.test(word) ? 'an' : 'a')

const BASIS = {
  weather: 'from your past bills and the weather forecast',
  'last year': 'from the same time last year',
  'last bill': 'from your last bill',
}

// One kind of bill: the latest one, why it moved, and the next one.
//
// `bills` are the ones read from paper (with dates); `paid` is every payment of
// this kind, so a bill typed in as a plain expense still counts for money.
export default function BillKind({ kind, bills, paid, temps, hasCity, onEdit }) {
  const [open, setOpen] = useState(false)
  const Icon = KIND_ICON[kind]
  const latest = bills.at(-1)
  const stats = useMemo(() => (latest ? billStats(latest, bills) : null), [latest, bills])
  const unit = latest?.utility?.unit || ''
  const wNow = latest && temps ? periodWeather(temps, latest.utility.from, latest.utility.to) : null
  const wPrev = stats?.previous && temps ? periodWeather(temps, stats.previous.utility.from, stats.previous.utility.to) : null
  const why = stats ? whySentences(kind, stats.why, wNow, wPrev, unit) : []
  const next = useMemo(() => (bills.length ? predictNext(kind, bills, temps || {}) : null), [kind, bills, temps])
  const yearPaid = paid.reduce((s, i) => s + i.amount, 0)

  return (
    <section className="card space-y-2.5 p-4" aria-label={KIND_LABEL[kind]}>
      <button type="button" onClick={() => setOpen(true)} className="flex w-full items-center gap-2 text-left">
        <span
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
          style={{ background: `${HOUSE_COLORS[kind]}22`, color: HOUSE_COLORS[kind] }}
        >
          <Icon size={15} aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-gray-900 dark:text-gray-100">{KIND_LABEL[kind]}</span>
          <span className="block text-[11px] text-gray-500 dark:text-gray-400">
            {latest ? `${latest.company} · ${span(latest)}` : `${paid.length} payment${paid.length === 1 ? '' : 's'} this year`}
          </span>
        </span>
        <span className="text-right">
          <span className="block text-sm font-bold tabular-nums text-gray-900 dark:text-gray-100">
            {latest ? yen(latest.amount) : yen(yearPaid)}
          </span>
          {stats?.why && Math.round(stats.why.change) !== 0 && (
            <span className={`block text-[11px] tabular-nums ${stats.why.change > 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
              {signed(stats.why.change)}
            </span>
          )}
        </span>
        <ChevronRight size={14} className="shrink-0 text-gray-400" aria-hidden="true" />
      </button>

      {!latest && (
        <p className="text-[11px] text-gray-500 dark:text-gray-400">
          Upload {article(KIND_LABEL[kind])} {KIND_LABEL[kind].toLowerCase()} bill to see usage, why it changed and the next one.
        </p>
      )}

      {latest && (
        <div className="grid grid-cols-3 gap-2 text-center">
          <Small label="a day" value={yen(stats.perDay)} />
          {stats.usagePerDay != null ? (
            <>
              <Small label={`${unit} used`} value={amountOf(latest.utility.usage, 0)} sub={`${daily(stats.usagePerDay)} a day`} />
              <Small label={`per ${unit}`} value={`¥${amountOf(stats.unitPrice)}`} />
            </>
          ) : (
            <Small label="days" value={latest.utility.days} />
          )}
        </div>
      )}

      {stats?.lastYearUsage != null && latest.utility.usage > 0 && (
        <p className="text-[11px] text-gray-500 dark:text-gray-400">
          Same time last year: {amountOf(stats.lastYearUsage, 0)} {unit}
          {stats.lastYear ? ` (${yen(stats.lastYear.amount)})` : ''}. This time{' '}
          {latest.utility.usage >= stats.lastYearUsage ? 'up' : 'down'}{' '}
          {Math.round(Math.abs(latest.utility.usage / stats.lastYearUsage - 1) * 100)}%.
        </p>
      )}

      {why.length > 0 && (
        <div className="rounded-xl bg-gray-100/80 p-3 dark:bg-neutral-800/50">
          <p className="text-[11px] font-semibold text-gray-700 dark:text-gray-200">
            Why it is {signed(stats.why.change)} from the last bill
          </p>
          <ul className="mt-1 space-y-1 text-[11px] leading-relaxed text-gray-600 dark:text-gray-300">
            {why.map((line) => (
              <li key={line}>• {line}</li>
            ))}
          </ul>
        </div>
      )}
      {latest && stats?.previous && !hasCity && (kind === 'electricity' || kind === 'gas') && (
        <p className="flex items-center gap-1.5 text-[11px] text-gray-500 dark:text-gray-400">
          <CloudSun size={12} aria-hidden="true" /> Pick your city above to see the weather's part.
        </p>
      )}

      {next && (
        <p className="rounded-xl border border-dashed border-gray-500/30 p-2.5 text-[11px] text-gray-600 dark:text-gray-300">
          <span className="font-semibold">Next bill</span> ({day(next.from)} – {day(next.to)}): about{' '}
          <span className="font-semibold tabular-nums">{yen(next.amount)}</span>
          {next.low != null && (
            <span className="tabular-nums">
              {' '}
              ({yen(next.low)} to {yen(next.high)})
            </span>
          )}
          , {BASIS[next.basis]}.
          {next.weather && (kind === 'electricity' || kind === 'gas') && ` Expected ${next.weather.mean.toFixed(1)}°C on average.`}
        </p>
      )}

      {open && (
        <KindSheet
          kind={kind}
          bills={bills}
          paid={paid}
          temps={temps}
          onClose={() => setOpen(false)}
          onEdit={
            onEdit &&
            ((id) => {
              setOpen(false)
              onEdit(id)
            })
          }
        />
      )}
    </section>
  )
}

function Small({ label, value, sub }) {
  return (
    <div className="rounded-xl bg-gray-100/80 p-2 dark:bg-neutral-800/50">
      <p className="text-sm font-bold tabular-nums text-gray-900 dark:text-gray-100">{value}</p>
      <p className="text-[10px] text-gray-500 dark:text-gray-400">{label}</p>
      {sub && <p className="text-[10px] tabular-nums text-gray-400">{sub}</p>}
    </div>
  )
}

// Every bill of this kind: the amount as a bar, and the average temperature
// of its period as a line, so a cold month and a big bill sit side by side.
function KindSheet({ kind, bills, paid, temps, onClose, onEdit }) {
  const ct = chartTheme()
  const rows = bills.slice(-12).map((b) => {
    const w = temps ? periodWeather(temps, b.utility.from, b.utility.to) : null
    return {
      id: b.id,
      label: day(b.utility.to),
      amount: b.amount,
      temp: w ? Number(w.mean.toFixed(1)) : null,
    }
  })
  const showTemp = rows.some((r) => r.temp != null) && kind !== 'internet'
  const loose = paid.filter((p) => !p.utility)

  return (
    <BottomSheet onClose={onClose} title={KIND_LABEL[kind]}>
      {rows.length > 1 && (
        <div className="h-48" role="img" aria-label={`${KIND_LABEL[kind]} bills${showTemp ? ' and the average temperature' : ''}`}>
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={rows} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={ct.grid} />
              <XAxis dataKey="label" fontSize={10} stroke={ct.tick} />
              <YAxis yAxisId="yen" fontSize={10} stroke={ct.tick} width={48} tickFormatter={(v) => `¥${Math.round(v / 1000)}k`} />
              {showTemp && <YAxis yAxisId="temp" orientation="right" fontSize={10} stroke={ct.tick} width={30} unit="°" />}
              <Tooltip
                contentStyle={ct.tooltip}
                formatter={(v, name) => (name === 'Average temperature' ? `${v}°C` : yen(v))}
                cursor={{ fill: 'rgba(255,255,255,0.04)' }}
              />
              <Bar yAxisId="yen" dataKey="amount" name="Bill" fill={HOUSE_COLORS[kind]} radius={[4, 4, 0, 0]} />
              {showTemp && (
                <Line yAxisId="temp" dataKey="temp" name="Average temperature" stroke="#7fe7ff" strokeWidth={2} dot={{ r: 2 }} connectNulls />
              )}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}
      <ul className="divide-y divide-gray-200 text-sm dark:divide-white/5">
        {[...bills].reverse().map((b) => {
          const s = billStats(b, bills)
          return (
            <li key={b.id} className="flex items-center justify-between gap-2 py-2">
              <span className="min-w-0 flex-1">
                <span className="block text-gray-900 dark:text-gray-100">{span(b)}</span>
                <span className="block text-[11px] text-gray-500 dark:text-gray-400">
                  {b.utility.days} days
                  {b.utility.usage > 0 ? ` · ${amountOf(b.utility.usage, 0)} ${b.utility.unit}` : ''} · {yen(s.perDay)} a day
                </span>
              </span>
              <span className="text-right">
                <span className="block font-semibold tabular-nums text-gray-900 dark:text-gray-100">{yen(b.amount)}</span>
                {s.why && (
                  <span className={`block text-[11px] tabular-nums ${s.why.change > 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                    {signed(s.why.change)}
                  </span>
                )}
              </span>
              {onEdit && (
                <button
                  type="button"
                  onClick={() => onEdit(b.id)}
                  aria-label={`Edit the bill for ${span(b)}`}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-gray-400 hover:text-indigo-400 touch-manipulation"
                >
                  <Pencil size={13} />
                </button>
              )}
            </li>
          )
        })}
        {loose.map((p) => (
          <li key={p.id} className="flex items-center justify-between gap-2 py-2">
            <span className="min-w-0">
              <span className="block text-gray-900 dark:text-gray-100">{p.company}</span>
              <span className="block text-[11px] text-gray-500 dark:text-gray-400">{p.day} · payment, no bill uploaded</span>
            </span>
            <span className="font-semibold tabular-nums text-gray-900 dark:text-gray-100">{yen(p.amount)}</span>
          </li>
        ))}
      </ul>
    </BottomSheet>
  )
}
