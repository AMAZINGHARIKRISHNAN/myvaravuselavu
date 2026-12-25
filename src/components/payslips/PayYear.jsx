import { useMemo } from 'react'
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts'
import { Landmark } from 'lucide-react'
import { formatJPY } from '../../lib/format'
import { chartTheme, PAY_COLORS } from '../../lib/chartTheme'
import { monthBars, yearTotals } from '../../lib/payslipBook'

// One year of payslips: what you earned, what reached the bank, what the
// government took, and the bonus — then the same, month by month, as bars
// that stack to what was earned. Tap a bar to open that month.

const yen = (n) => formatJPY(Math.round(n || 0))
const pct = (v) => (Number.isFinite(v) ? `${Math.round(v * 100)}%` : '—')
const short = (v) => `¥${new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(v)}`
const monthName = (period) =>
  new Date(Number(period.slice(0, 4)), Number(period.slice(5, 7)) - 1, 1).toLocaleDateString('en-GB', { month: 'short' })

export default function PayYear({ slips, year, years, onYear, onOpenMonth }) {
  const total = useMemo(() => yearTotals(slips, year), [slips, year])
  const before = useMemo(() => (years.includes(year - 1) ? yearTotals(slips, year - 1) : null), [slips, year, years])
  const bars = useMemo(
    () => monthBars(slips, year).map((b) => ({ ...b, label: `${monthName(b.period)}${b.bonus ? '★' : ''}` })),
    [slips, year]
  )
  const ct = chartTheme()

  return (
    <section className="card space-y-3 p-4" aria-label={`Pay in ${year}`}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-gray-900 dark:text-gray-100">Your pay in {year}</h2>
        {years.length > 1 && (
          <div className="flex gap-1">
            {years.map((y) => (
              <button
                key={y}
                type="button"
                onClick={() => onYear(y)}
                aria-pressed={y === year}
                className={`min-h-9 rounded-full px-3 text-xs font-medium ${
                  y === year ? 'bg-indigo-600 text-white' : 'bg-gray-100 text-gray-600 dark:bg-neutral-800 dark:text-gray-300'
                }`}
              >
                {y}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2 text-center">
        <Figure label="Earned (before deductions)" value={yen(total.gross)} />
        <Figure label="Take-home" value={yen(total.net)} sub={`${pct(total.netPct)} of earned`} tone="good" />
        <Figure label="To the government" value={yen(total.government)} sub={`${pct(total.governmentPct)} of earned`} tone="bad" />
        <Figure
          label={total.bonuses ? `Bonus (${total.bonuses})` : 'Bonus'}
          value={total.bonuses ? yen(total.bonusGross) : '—'}
          sub={total.bonuses ? `${yen(total.bonusNet)} take-home` : 'none this year'}
        />
      </div>

      {/* Where the government's share went. */}
      <div className="rounded-xl bg-gray-100/80 p-3 text-xs dark:bg-neutral-800/50">
        <p className="flex items-center gap-1.5 font-semibold text-gray-700 dark:text-gray-200">
          <Landmark size={13} aria-hidden="true" /> Paid to the government
        </p>
        <Split color={PAY_COLORS.tax} label="Tax (income + resident)" value={total.tax} of={total.government} />
        <Split color={PAY_COLORS.social} label="Insurance and pension" value={total.social} of={total.government} />
        {total.other > 0 && (
          <p className="mt-1.5 text-[11px] text-gray-500 dark:text-gray-400">
            Other deductions (not tax): {yen(total.other)}
          </p>
        )}
        {before && before.gross > 0 && (
          <p className="mt-1.5 border-t border-gray-200 pt-1.5 text-[11px] text-gray-500 dark:border-white/5 dark:text-gray-400">
            In {year - 1}: earned {yen(before.gross)}, paid {yen(before.government)} to the government
            ({pct(before.governmentPct)}).
          </p>
        )}
      </div>

      {bars.length > 0 && (
        <div>
          <div className="h-52" role="img" aria-label={`Each month of ${year}: take-home, tax, insurance and other deductions`}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={bars} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={ct.grid} />
                <XAxis dataKey="label" fontSize={11} stroke={ct.tick} interval={0} />
                <YAxis fontSize={11} stroke={ct.tick} tickFormatter={short} width={54} />
                <Tooltip formatter={(v) => yen(v)} contentStyle={ct.tooltip} cursor={{ fill: 'rgba(255,255,255,0.04)' }} />
                {[
                  ['net', 'Take-home'],
                  ['tax', 'Tax'],
                  ['social', 'Insurance'],
                  ['other', 'Other'],
                ].map(([key, name], i) => (
                  <Bar
                    key={key}
                    dataKey={key}
                    name={name}
                    stackId="pay"
                    fill={PAY_COLORS[key]}
                    radius={i === 3 ? [4, 4, 0, 0] : 0}
                    onClick={(entry) => onOpenMonth(entry?.payload?.period ?? entry?.period)}
                    className="cursor-pointer"
                  />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-1 text-[10px] text-gray-400 dark:text-gray-500">
            <span style={{ color: PAY_COLORS.net }}>■</span> take-home{' '}
            <span style={{ color: PAY_COLORS.tax }}>■</span> tax{' '}
            <span style={{ color: PAY_COLORS.social }}>■</span> insurance{' '}
            <span style={{ color: PAY_COLORS.other }}>■</span> other · ★ bonus month · tap a bar for that month
          </p>
        </div>
      )}
    </section>
  )
}

function Figure({ label, value, sub, tone }) {
  const color =
    tone === 'good'
      ? 'text-emerald-600 dark:text-emerald-400'
      : tone === 'bad'
        ? 'text-rose-500 dark:text-rose-400'
        : 'text-gray-900 dark:text-gray-100'
  return (
    <div className="rounded-xl bg-gray-100/80 p-2.5 dark:bg-neutral-800/50">
      <p className={`text-sm font-bold tabular-nums ${color}`}>{value}</p>
      <p className="text-[10px] text-gray-500 dark:text-gray-400">{label}</p>
      {sub && <p className="text-[10px] tabular-nums text-gray-400">{sub}</p>}
    </div>
  )
}

function Split({ color, label, value, of }) {
  return (
    <div className="mt-1.5">
      <div className="flex justify-between gap-2 text-[11px] text-gray-600 dark:text-gray-300">
        <span>{label}</span>
        <span className="tabular-nums font-medium">{yen(value)}</span>
      </div>
      <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-gray-200 dark:bg-neutral-700">
        <span className="block h-full" style={{ width: `${of > 0 ? (value / of) * 100 : 0}%`, background: color }} />
      </div>
    </div>
  )
}
