import { useMemo, useState } from 'react'
import { ResponsiveContainer, BarChart, Bar, XAxis, Tooltip } from 'recharts'
import { Download } from 'lucide-react'
import { downloadCsv } from '../../lib/csv'
import { formatJPY } from '../../lib/format'
import { chartTheme, PAY_COLORS } from '../../lib/chartTheme'
import { bookCsv, lineHistory, payBook, slipFigures, slipColumn } from '../../lib/payslipBook'
import { lineName } from '../../lib/payslipTerms'
import BottomSheet from '../ui/BottomSheet'

// Every line of every payslip in one table: a row per item, a column per
// month, the year's total at the end. Tap an item to see its own history.

const yen = (n) => formatJPY(Math.round(n || 0))
const monthName = (period) =>
  new Date(Number(period.slice(0, 4)), Number(period.slice(5, 7)) - 1, 1).toLocaleDateString('en-GB', { month: 'short' })
const fullMonth = (period) =>
  new Date(Number(period.slice(0, 4)), Number(period.slice(5, 7)) - 1, 1).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })

const GROUPS = [
  { key: 'payments', title: 'Pay' },
  { key: 'tax', title: 'Tax' },
  { key: 'social', title: 'Insurance and pension' },
  { key: 'other', title: 'Other deductions' },
]

export default function PayTable({ slips, year }) {
  const book = useMemo(() => payBook(slips), [slips])
  const [open, setOpen] = useState(null)

  const columns = book.columns.filter((c) => c.period.startsWith(`${year}-`))
  const ids = new Set(columns.map((c) => c.id))
  const rows = book.rows
    .map((r) => ({ ...r, yearTotal: columns.reduce((s, c) => s + (r.cells[c.id] || 0), 0) }))
    .filter((r) => Object.keys(r.cells).some((id) => ids.has(id)))
  const figures = useMemo(() => {
    const byId = new Map(slips.map((s) => [slipColumn(s), slipFigures(s)]))
    return columns.map((c) => byId.get(c.id))
  }, [slips, columns])

  if (columns.length === 0) return null
  const sumOf = (key) => figures.reduce((s, f) => s + (f?.[key] || 0), 0)

  return (
    <section className="card space-y-2 p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-gray-900 dark:text-gray-100">Every item, month by month</h2>
        <button
          type="button"
          onClick={() => {
            const { rows: csvRows, columns: csvColumns } = bookCsv(slips, year)
            downloadCsv(`payslips-${year}.csv`, csvRows, csvColumns)
          }}
          className="flex min-h-9 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium text-indigo-500 hover:bg-indigo-500/10 dark:text-indigo-300"
        >
          <Download size={12} aria-hidden="true" /> Excel
        </button>
      </div>
      <p className="-mt-1 text-[11px] text-gray-500 dark:text-gray-400">
        {year} · tap an item to see its history. Slide sideways for more months.
      </p>
      <div className="overflow-x-auto rounded-xl bg-gray-50 px-2 pb-2 dark:bg-neutral-800">
        <table className="w-max min-w-full border-separate border-spacing-0 text-[11px]">
          <thead>
            <tr>
              <th scope="col" className="sticky left-0 z-10 bg-gray-50 pr-2 text-left font-medium text-gray-500 dark:bg-neutral-800 dark:text-gray-400">
                Item
              </th>
              {columns.map((c) => (
                <th key={c.id} scope="col" className="px-2 text-right font-medium text-gray-500 dark:text-gray-400">
                  {monthName(c.period)}
                  {c.kind === 'bonus' && <span className="block text-[10px] text-indigo-400">bonus</span>}
                </th>
              ))}
              <th scope="col" className="pl-2 text-right font-semibold text-gray-700 dark:text-gray-200">Total</th>
            </tr>
          </thead>
          <tbody>
            {GROUPS.map((g) => {
              const list = rows.filter((r) => r.group === g.key)
              if (list.length === 0) return null
              return [
                <tr key={`${g.key}-head`}>
                  <th
                    scope="rowgroup"
                    colSpan={columns.length + 2}
                    className="sticky left-0 bg-gray-50 pt-3 pb-1 text-left text-[11px] font-semibold text-gray-700 dark:bg-neutral-800 dark:text-gray-200"
                  >
                    {g.title}
                  </th>
                </tr>,
                ...list.map((r) => (
                  <tr key={r.key} className="border-t border-gray-100 dark:border-white/5">
                    <th scope="row" className="sticky left-0 z-10 max-w-40 bg-gray-50 pr-2 text-left font-normal dark:bg-neutral-800">
                      <button type="button" onClick={() => setOpen(r)} className="min-h-9 w-full text-left">
                        <span className="block truncate text-gray-800 dark:text-gray-100">{lineName(r)}</span>
                      </button>
                    </th>
                    {columns.map((c) => (
                      <td key={c.id} className="px-2 text-right tabular-nums text-gray-700 dark:text-gray-200">
                        {Number.isFinite(r.cells[c.id]) ? yen(r.cells[c.id]) : <span className="text-gray-300 dark:text-gray-600">—</span>}
                      </td>
                    ))}
                    <td className="pl-2 text-right font-semibold tabular-nums text-gray-900 dark:text-gray-100">{yen(r.yearTotal)}</td>
                  </tr>
                )),
              ]
            })}
            {[
              ['gross', 'Earned', 'text-gray-900 dark:text-gray-100'],
              ['government', 'To the government', 'text-rose-500 dark:text-rose-400'],
              ['deductions', 'All deductions', 'text-gray-600 dark:text-gray-300'],
              ['net', 'Take-home', 'text-emerald-600 dark:text-emerald-400'],
            ].map(([key, label, tone], i) => (
              <tr key={key}>
                <th
                  scope="row"
                  className={`sticky left-0 z-10 bg-gray-50 pr-2 text-left font-semibold dark:bg-neutral-800 ${tone} ${i === 0 ? 'pt-3' : ''}`}
                >
                  {label}
                </th>
                {figures.map((f, k) => (
                  <td key={columns[k].id} className={`px-2 text-right font-semibold tabular-nums ${tone} ${i === 0 ? 'pt-3' : ''}`}>
                    {yen(f?.[key])}
                  </td>
                ))}
                <td className={`pl-2 text-right font-bold tabular-nums ${tone} ${i === 0 ? 'pt-3' : ''}`}>{yen(sumOf(key))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {open && <LineSheet row={open} columns={book.columns} onClose={() => setOpen(null)} />}
    </section>
  )
}

// One item across every slip you have saved.
function LineSheet({ row, columns, onClose }) {
  const history = useMemo(() => lineHistory(row, columns), [row, columns])
  const ct = chartTheme()
  const deduction = row.side === 'deductions'
  const color = PAY_COLORS[row.group] || PAY_COLORS.net
  const data = history.points.map((p) => ({ ...p, label: `${monthName(p.period)}${p.kind === 'bonus' ? '★' : ''}` }))

  return (
    <BottomSheet onClose={onClose} title={lineName(row)}>
      <p className="text-xs text-gray-500 dark:text-gray-400">{GROUPS.find((g) => g.key === row.group)?.title}</p>
      <div className="grid grid-cols-2 gap-2 text-center">
        <Box label="All slips together" value={yen(history.total)} />
        <Box label="Usual month" value={history.average === null ? '—' : yen(history.average)} />
        <Box label="Highest" value={history.highest ? yen(history.highest.amount) : '—'} sub={history.highest && fullMonth(history.highest.period)} />
        <Box label="Lowest" value={history.lowest ? yen(history.lowest.amount) : '—'} sub={history.lowest && fullMonth(history.lowest.period)} />
      </div>

      {data.length > 1 && (
        <div className="h-36" role="img" aria-label={`${lineName(row)} on each slip`}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
              <XAxis dataKey="label" fontSize={10} stroke={ct.tick} interval="preserveStartEnd" />
              <Tooltip formatter={(v) => yen(v)} contentStyle={ct.tooltip} cursor={{ fill: 'rgba(255,255,255,0.04)' }} />
              <Bar dataKey="amount" name={lineName(row)} fill={color} radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}

      <div className="space-y-1">
        {[...history.points].reverse().map((p) => {
          // A deduction going up costs you; pay going up is good.
          const good = p.change ? (deduction ? p.change < 0 : p.change > 0) : null
          return (
            <div key={p.id} className="flex items-center gap-2 text-xs">
              <span className="w-24 shrink-0 text-gray-600 dark:text-gray-300">
                {fullMonth(p.period)}
                {p.kind === 'bonus' && <span className="text-indigo-400"> bonus</span>}
              </span>
              <span className="min-w-0 flex-1 text-right font-medium tabular-nums text-gray-900 dark:text-gray-100">{yen(p.amount)}</span>
              <span
                className={`w-20 shrink-0 text-right tabular-nums ${
                  good === null ? 'text-gray-400' : good ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500 dark:text-rose-400'
                }`}
              >
                {p.change ? `${p.change > 0 ? '+' : '−'}${yen(Math.abs(p.change))}` : p.kind === 'bonus' ? '' : '—'}
              </span>
            </div>
          )
        })}
      </div>
      <p className="text-[10px] text-gray-400">
        Change is from the salary slip before. {deduction ? 'A deduction going up costs you, so it reads red.' : 'More pay reads green.'}
      </p>
    </BottomSheet>
  )
}

function Box({ label, value, sub }) {
  return (
    <div className="rounded-xl bg-gray-100/80 p-2.5 dark:bg-neutral-800/50">
      <p className="text-sm font-bold tabular-nums text-gray-900 dark:text-gray-100">{value}</p>
      <p className="text-[10px] text-gray-500 dark:text-gray-400">{label}</p>
      {sub && <p className="text-[10px] text-gray-400">{sub}</p>}
    </div>
  )
}
