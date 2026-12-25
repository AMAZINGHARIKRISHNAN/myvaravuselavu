import { useMemo, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { calculatorFields, calculatorInput, calculatorResult } from '../../lib/tax/calculator'
import { estimate } from '../../lib/tax/engine'
import { familyScenarios } from '../../lib/tax/overview'
import Skeleton from '../ui/Skeleton'
import { kindLabel, yen } from './labels'

const EXTRA_KINDS = ['general', 'specific', 'elderly']
const claimable = (c) => c.status?.rule?.kind && c.status.rule.kind !== 'under16'
const pct = (n) => `${(n * 100).toFixed(1)}%`

// Try the year with different numbers. Nothing here is saved.
export default function CalculatorTab({ year, rules, data }) {
  if (data.loading) return <Skeleton className="h-48 w-full" />
  if (data.error) return <p className="card p-4 text-xs text-red-600 dark:text-red-400">{data.error}</p>
  if (!rules) return null
  // Keyed by year, so changing the year starts again from that year's payslips.
  return <Calculator key={year} year={year} rules={rules} data={data} />
}

function Calculator({ year, rules, data }) {
  const { cards, figures } = data
  const people = cards.filter(claimable)
  const under16 = cards.filter((c) => c.status?.rule?.kind === 'under16').length
  const fromSlips = { gross: figures.taxable || '', social: figures.social || '' }
  const [form, setForm] = useState({ ...fromSlips, ideco: '', life: '', hometown: '', medical: '' })
  const [picked, setPicked] = useState(() => new Set(people.filter((c) => ['ready', 'action'].includes(c.status.status)).map((c) => c.person.id)))
  const [extra, setExtra] = useState({ general: 0, specific: 0, elderly: 0 })
  const fields = calculatorFields(rules)
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value.replace(/[^\d]/g, '') }))

  const kinds = [
    ...people.filter((c) => picked.has(c.person.id)).map((c) => c.status.rule.kind),
    ...EXTRA_KINDS.flatMap((k) => Array.from({ length: extra[k] }, () => k)),
    ...Array.from({ length: under16 }, () => 'under16'),
  ]
  const made = calculatorInput({ ...form, kinds }, rules)
  const est = useMemo(() => estimate(made.input, year), [JSON.stringify(made.input), year]) // eslint-disable-line react-hooks/exhaustive-deps
  const result = calculatorResult(est, made)
  const scenarios = useMemo(
    () =>
      people.length
        ? familyScenarios({
            year,
            input: { ...made.input, dependents: [] },
            people: people.map((c) => ({ name: c.person.nickname, kind: c.status.rule.kind, cash: c.status.rule.target || 0 })),
          })
        : null,
    [JSON.stringify(made.input), year, people.length] // eslint-disable-line react-hooks/exhaustive-deps
  )
  const hasPay = made.input.gross > 0

  return (
    <div className="space-y-4">
      <section aria-label="Your numbers" className="card space-y-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-gray-900 dark:text-white">Your numbers for {year}</h2>
          {figures.slips > 0 && (
            <button type="button" onClick={() => setForm((f) => ({ ...f, ...fromSlips }))} className="flex min-h-9 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
              <RotateCcw size={12} /> Use my payslips
            </button>
          )}
        </div>
        <p className="text-[11px] text-gray-500 dark:text-gray-400">
          {figures.slips > 0
            ? `Filled in from ${figures.slips} payslip${figures.slips === 1 ? '' : 's'}${figures.months < 12 ? ` (${figures.months} of 12 months: type the full year to see the full year)` : ''}. Change anything to try it. Nothing here is saved.`
            : 'No payslips for this year yet. Type your yearly pay to try it. Nothing here is saved.'}
        </p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Money label="Yearly pay before deductions" value={form.gross} onChange={set('gross')} />
          <Money label="Social insurance paid in the year" value={form.social} onChange={set('social')} />
        </div>

        <fieldset className="space-y-1.5">
          <legend className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Family I claim</legend>
          {people.length === 0 && <p className="text-[11px] text-gray-500 dark:text-gray-400">No family members with a date of birth yet. Add them in Family, or use the counts below.</p>}
          {people.map((c) => (
            <label key={c.person.id} className="flex min-h-10 items-center gap-2 text-xs text-gray-900 dark:text-gray-100">
              <input
                type="checkbox"
                checked={picked.has(c.person.id)}
                onChange={(e) =>
                  setPicked((s) => {
                    const next = new Set(s)
                    if (e.target.checked) next.add(c.person.id)
                    else next.delete(c.person.id)
                    return next
                  })
                }
                className="h-4 w-4"
              />
              <span>
                {c.person.nickname} <span className="text-gray-500 dark:text-gray-400">· {kindLabel(c.status.rule.kind, rules)}</span>
              </span>
            </label>
          ))}
          <details>
            <summary className="min-h-9 cursor-pointer py-2 text-[11px] font-medium text-gray-600 dark:text-gray-300">Other dependents</summary>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {EXTRA_KINDS.map((k) => (
                <label key={k} className="block text-[11px] text-gray-600 dark:text-gray-300">
                  {kindLabel(k, rules)}
                  <input type="number" min="0" max="9" value={extra[k]} onChange={(e) => setExtra((x) => ({ ...x, [k]: Math.max(0, Math.min(9, Math.floor(Number(e.target.value) || 0))) }))} className="input mt-1" />
                </label>
              ))}
            </div>
          </details>
        </fieldset>

        <details>
          <summary className="min-h-9 cursor-pointer py-2 text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Other deductions</summary>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Money label="iDeCo paid in the year" value={form.ideco} onChange={set('ideco')} />
            {fields.life && <Money label="Life insurance deduction (the amount on the insurer's certificate)" value={form.life} onChange={set('life')} />}
            {fields.hometown && <Money label="Hometown donation (furusato nozei)" value={form.hometown} onChange={set('hometown')} />}
            {fields.medical && <Money label="Medical costs you paid" value={form.medical} onChange={set('medical')} />}
          </div>
        </details>
      </section>

      {!hasPay && <p className="card p-4 text-xs text-gray-600 dark:text-gray-300">Type your yearly pay to see the result.</p>}

      {hasPay && result && (
        <section aria-label="Result" className="card space-y-3 p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-gray-900 dark:text-white">Result</h2>
            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300">Estimate</span>
          </div>
          <dl className="grid grid-cols-2 gap-2 lg:grid-cols-5">
            <Stat label="Income tax" value={yen(result.incomeTax)} />
            <Stat label={`Resident tax (from June ${year + 1})`} value={yen(result.residentTax)} />
            <Stat label="Total tax" value={yen(result.total)} strong />
            <Stat label="Tax as a share of pay" value={pct(result.rate)} />
            <Stat label="Take-home after tax and insurance" value={yen(result.takeHome)} />
          </dl>
          {made.parts.medical > 0 && <p className="text-[11px] text-gray-500 dark:text-gray-400">Medical costs: {yen(made.parts.medical)} counts, the part over {yen(made.parts.medicalFloor)}. This needs a tax return.</p>}
          {made.parts.donation > 0 && (
            <p className="text-[11px] text-gray-500 dark:text-gray-400">
              Hometown donation: {yen(result.creditUsed)} comes off resident tax, and you paid {yen(made.parts.donation)}. It prepays tax; it does not cut it.
              {result.creditLost > 0 ? ` ${yen(result.creditLost)} is over your limit and does not come back.` : ''}
            </p>
          )}
          {result.lockedOrSpent > 0 && <p className="text-[11px] text-gray-500 dark:text-gray-400">Cash you paid out for these deductions: {yen(result.lockedOrSpent)}. It is not in the take-home figure.</p>}
          {est.unverified.length > 0 && <p className="text-[11px] text-amber-800 dark:text-amber-300">Some rules used are not confirmed on an official page. Confirm with the tax office.</p>}

          <details>
            <summary className="min-h-10 cursor-pointer py-2.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300">How was this calculated?</summary>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Steps title="Income tax" steps={[{ label: 'Yearly pay', amount: made.input.gross }, ...est.incomeTax.steps]} />
              <Steps title="Resident tax" steps={est.residentTax.steps} total={est.residentTax.tax} />
            </div>
            <p className="mt-2 text-[11px] text-gray-500 dark:text-gray-400">Every figure comes from the checked rules for {year}. The sources are listed in Learn.</p>
          </details>
        </section>
      )}

      {hasPay && scenarios?.ok && (
        <section aria-label="Compare family claims" className="card space-y-2 p-4">
          <h2 className="text-sm font-semibold text-gray-900 dark:text-white">Who to claim: side by side</h2>
          <p className="text-[11px] text-gray-500 dark:text-gray-400">The tax saved is never profit: look at the cash you must send to get it.</p>
          <div className="-mx-1 overflow-x-auto px-1">
            <table className="w-full min-w-[30rem] text-right text-xs tabular-nums">
              <thead>
                <tr className="text-[10px] uppercase tracking-wide text-gray-500 dark:text-gray-400">
                  <th scope="col" className="py-1.5 text-left font-medium">Claim</th>
                  <th scope="col" className="font-medium">Income tax</th>
                  <th scope="col" className="font-medium">Resident tax</th>
                  <th scope="col" className="font-medium">Total tax</th>
                  <th scope="col" className="font-medium">Tax saved</th>
                  <th scope="col" className="font-medium">Cash I must send</th>
                </tr>
              </thead>
              <tbody>
                {scenarios.rows.map((r) => (
                  <tr key={r.name} className="border-t border-gray-200 text-gray-900 dark:border-white/10 dark:text-gray-100">
                    <th scope="row" className="py-2 text-left font-medium">{r.name}</th>
                    <td>{yen(r.incomeTax)}</td>
                    <td>{yen(r.residentTax)}</td>
                    <td className="font-semibold">{yen(r.total)}</td>
                    <td className="font-semibold text-emerald-700 dark:text-emerald-300">{yen(r.saved)}</td>
                    <td className="font-semibold text-amber-800 dark:text-amber-300">
                      {yen(r.cashToSend)}
                      {r.proofOnly > 0 ? ' + proof' : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-gray-500 dark:text-gray-400">"+ proof" means a person with no minimum amount: at least one real transfer with its receipt is still needed. Estimate.</p>
        </section>
      )}
    </div>
  )
}

function Money({ label, value, onChange }) {
  return (
    <label className="block text-xs text-gray-600 dark:text-gray-300">
      {label}
      <span className="relative mt-1 block">
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-500">¥</span>
        <input aria-label={label} inputMode="numeric" value={value === '' ? '' : Number(value).toLocaleString('en-US')} onChange={onChange} placeholder="0" className="input pl-7 tabular-nums" />
      </span>
    </label>
  )
}

function Stat({ label, value, strong }) {
  return (
    <div className="rounded-xl bg-gray-100 px-3 py-2 dark:bg-neutral-800">
      <dt className="text-[10px] text-gray-500 dark:text-gray-400">{label}</dt>
      <dd className={`tabular-nums text-gray-900 dark:text-white ${strong ? 'text-lg font-bold' : 'text-sm font-semibold'}`}>{value}</dd>
    </div>
  )
}

function Steps({ title, steps, total }) {
  return (
    <div>
      <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">{title}</p>
      <ol className="mt-1 space-y-1">
        {steps.map((s, i) => (
          <li key={i} className="flex items-baseline justify-between gap-3 text-[11px] text-gray-700 dark:text-gray-300">
            <span>{s.label}</span>
            <span className="shrink-0 tabular-nums">{s.amount < 0 ? `− ${yen(-s.amount)}` : yen(s.amount)}</span>
          </li>
        ))}
        {total != null && (
          <li className="flex items-baseline justify-between gap-3 border-t border-gray-200 pt-1 text-[11px] font-semibold text-gray-900 dark:border-white/10 dark:text-white">
            <span>Resident tax</span>
            <span className="tabular-nums">{yen(total)}</span>
          </li>
        )}
      </ol>
    </div>
  )
}
