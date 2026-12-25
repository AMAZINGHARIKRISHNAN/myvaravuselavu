import { AlertTriangle, CheckCircle2, ChevronRight, Clock } from 'lucide-react'
import { STATUS_LABEL } from '../../lib/tax/family'
import { overviewStatus, payBreakdown } from '../../lib/tax/overview'
import Skeleton from '../ui/Skeleton'
import DeadlineList from './DeadlineList'
import { RELATION_LABEL, STATUS_STYLE, yen } from './labels'

const STATUS_TONE = {
  good: { box: 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-200', Icon: CheckCircle2 },
  action: { box: 'bg-amber-500/10 text-amber-900 dark:text-amber-200', Icon: Clock },
  urgent: { box: 'bg-red-500/10 text-red-800 dark:text-red-200', Icon: AlertTriangle },
}

const PART_COLOUR = {
  net: 'bg-emerald-500',
  social: 'bg-sky-500',
  incomeTax: 'bg-rose-500',
  residentTax: 'bg-orange-400',
  housing: 'bg-violet-500',
  other: 'bg-gray-400',
}

// The year in one screen: the one thing to do, four figures, the family, where
// the pay went, and the dates.
export default function OverviewTab({ year, rules, data, onTab }) {
  if (data.loading) return <Skeleton className="h-48 w-full" />
  if (data.error) return <p className="card p-4 text-xs text-red-600 dark:text-red-400">{data.error}</p>
  const { cards, toReview, figures, deadlines, today, summary } = data
  const status = overviewStatus({ year, cards, toReview, deadlines, figures, today })
  const tone = STATUS_TONE[status.tone]
  const parts = payBreakdown(figures)

  return (
    <div className="space-y-4">
      <section aria-label="Status" className={`flex items-center justify-between gap-3 rounded-2xl px-4 py-3.5 ${tone.box}`}>
        <p className="flex min-w-0 items-center gap-2 text-base font-semibold">
          <tone.Icon size={20} className="shrink-0" /> <span>{status.text}</span>
        </p>
        {status.action && (
          <button type="button" onClick={() => onTab(status.action.tab)} className="btn-primary flex min-h-10 shrink-0 items-center gap-1 px-3 text-xs">
            {status.action.label} <ChevronRight size={14} />
          </button>
        )}
      </section>

      {rules && (
        <section aria-label="Tax this year" className="space-y-2">
          {summary.ok ? (
            <>
              <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                <Figure label={`Total tax on ${year} income`} value={yen(summary.total)} />
                <Figure label={`Income tax ${year}`} value={yen(summary.incomeTax)} note={`${yen(summary.withheld)} taken from pay so far`} />
                <Figure label={`Resident tax from June ${year + 1}`} value={yen(summary.residentTax)} note="Paid monthly for a year" />
                <Figure
                  label="Saved by family support"
                  value={yen(summary.saved)}
                  note={summary.couldSave > summary.saved ? `Up to ${yen(summary.couldSave)} once everyone is ready` : `${summary.claimed} of ${cards.length} claimed`}
                  tone="good"
                />
              </dl>
              <p className="text-[11px] text-gray-500 dark:text-gray-400">
                Estimate, from {figures.slips} payslip{figures.slips === 1 ? '' : 's'}
                {summary.partial ? ` (${summary.months} of 12 months, so the year is not complete)` : ''}. Only people who are ready to claim are counted.
                {summary.refund > 0 ? ` About ${yen(summary.refund)} should come back in the year-end adjustment.` : ''}
                {summary.refund < 0
                  ? ` Your company took ${yen(summary.withheld)} for the year and this estimate is ${yen(summary.incomeTax)}. A gap like this usually means your company counted family members who are not ready to claim here yet.`
                  : ''}
                {summary.unverified.length > 0 ? ' Some rules used are not confirmed on an official page: confirm with the tax office.' : ''}
              </p>
            </>
          ) : (
            <div className="card flex items-center justify-between gap-3 p-4">
              <p className="text-xs text-gray-600 dark:text-gray-300">Your tax figures appear here once the {year} payslips are in.</p>
              <button type="button" onClick={() => onTab('payslips')} className="btn-ghost min-h-10 shrink-0 px-3 text-xs">
                Payslips
              </button>
            </div>
          )}
        </section>
      )}

      <section aria-label="Family" className="card space-y-3 p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-gray-900 dark:text-white">Family in {year}</h2>
          <button type="button" onClick={() => onTab('family')} className="flex min-h-9 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
            Open <ChevronRight size={13} />
          </button>
        </div>
        {cards.length === 0 && <p className="text-xs text-gray-600 dark:text-gray-300">No family members yet. Add the people you support in Family.</p>}
        {cards.map(({ person, status: s }) => (
          <FamilyBar key={person.id} person={person} status={s} />
        ))}
      </section>

      {parts.length > 0 && (
        <section aria-label="Where the pay went" className="card space-y-3 p-4">
          <h2 className="text-sm font-semibold text-gray-900 dark:text-white">
            Where {yen(figures.gross)} of pay went in {year}
          </h2>
          <div className="flex h-5 w-full overflow-hidden rounded-full" role="img" aria-label={parts.map((p) => `${p.label} ${Math.round(p.share * 100)}%`).join(', ')}>
            {parts.map((p) => (
              <span key={p.key} className={PART_COLOUR[p.key]} style={{ width: `${p.share * 100}%` }} />
            ))}
          </div>
          <ul className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">
            {parts.map((p) => (
              <li key={p.key} className="flex items-center justify-between gap-2 text-xs">
                <span className="flex items-center gap-2 text-gray-700 dark:text-gray-300">
                  <span className={`h-2.5 w-2.5 rounded-sm ${PART_COLOUR[p.key]}`} /> {p.label}
                </span>
                <span className="font-semibold tabular-nums text-gray-900 dark:text-white">
                  {yen(p.amount)} <span className="font-normal text-gray-500 dark:text-gray-400">{Math.round(p.share * 100)}%</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-gray-500 dark:text-gray-400">From your payslips. Resident tax here is what was taken this year, for last year's income.</p>
        </section>
      )}

      <DeadlineList year={year} deadlines={deadlines} today={today} onTab={onTab} />
    </div>
  )
}

function Figure({ label, value, note, tone }) {
  return (
    <div className="card p-3">
      <dt className="text-[11px] text-gray-500 dark:text-gray-400">{label}</dt>
      <dd className={`text-xl font-bold tabular-nums ${tone === 'good' ? 'text-emerald-700 dark:text-emerald-300' : 'text-gray-900 dark:text-white'}`}>{value}</dd>
      {note && <p className="text-[10px] text-gray-500 dark:text-gray-400">{note}</p>}
    </div>
  )
}

// One person in one line: a yen bar when a minimum applies, otherwise whether
// the proof is there.
function FamilyBar({ person, status }) {
  const target = status?.rule?.target
  const counted = status?.sent?.total || 0
  const pct = target ? Math.min(100, Math.round((counted / target) * 100)) : null
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 truncate text-xs font-medium text-gray-900 dark:text-gray-100">
          {person.nickname} <span className="font-normal text-gray-500 dark:text-gray-400">· {RELATION_LABEL[person.relation] || 'Relative'}{status?.rule?.age != null ? ` · ${status.rule.age}` : ''}</span>
        </p>
        {status && <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${STATUS_STYLE[status.status]}`}>{STATUS_LABEL[status.status]}</span>}
      </div>
      {pct !== null ? (
        <>
          <div className="h-2 w-full overflow-hidden rounded-full bg-gray-200 dark:bg-neutral-800" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${person.nickname}: sent so far`}>
            <div className={`h-full rounded-full ${pct >= 100 ? 'bg-emerald-500' : 'bg-amber-500'}`} style={{ width: `${pct}%` }} />
          </div>
          <p className="text-[11px] text-gray-500 dark:text-gray-400">
            {yen(counted)} of {yen(target)} counted
            {status.remaining > 0 ? ` · ${yen(status.remaining)} still needed${status.monthly ? ` · ${yen(status.monthly)} a month` : ''}` : ''}
          </p>
        </>
      ) : (
        <p className="text-[11px] text-gray-500 dark:text-gray-400">{status?.missing?.[0] || status?.note || (status?.status === 'ready' ? 'No minimum amount. Proof is attached.' : 'No minimum amount. Proof needed.')}</p>
      )}
    </div>
  )
}
