import { CheckCircle2, ChevronRight, Circle, Pencil, Plus, Trash2 } from 'lucide-react'
import { STATUS_LABEL, monthsLeft, transferCount } from '../../lib/tax/family'
import BankDetails from './BankDetails'
import DocSlot from './DocSlot'
import { RELATION_LABEL, SLOT_LABEL, STATUS_STYLE, kindLabel, ruleSentence, sentDay, yen } from './labels'

// One family member for one tax year: the rule, the money counted, what is
// missing, their documents, bank details and transfers.
//   status   claimStatus(...) for the year, or null when the year has no rules
//   yearTransfers  this person's transfers sent in the year
//   plans    this person's planned transfers (never counted)
export default function PersonCard({ person, status, year, rules, yearTransfers, plans = [], files, onEdit, onReview, onLog, onPlan, onRemovePlan }) {
  const header = (id) => files.find((f) => f.id === id) || null
  const rule = status?.rule
  const sent = status?.sent.total ?? 0
  const target = rule?.target
  const pct = target ? Math.min(100, Math.round((sent / target) * 100)) : 0
  const docs = person.docs || {}
  const slots = ['relationship', 'translation', ...(person.exception && person.exception !== 'none' ? ['exception'] : [])]

  return (
    <article aria-label={person.nickname} className="card space-y-4 p-4">
      <header className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-gray-900 dark:text-white">{person.nickname}</h3>
          <p className="text-[11px] text-gray-500 dark:text-gray-400">
            {RELATION_LABEL[person.relation]}
            {rule?.age != null && ` · age ${rule.age} on Dec 31, ${year}`}
            {rule?.kind && rule.kind !== 'under16' && ` · ${kindLabel(rule.kind, rules)}`}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {status && <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${STATUS_STYLE[status.status]}`}>{STATUS_LABEL[status.status]}</span>}
          <button type="button" onClick={onEdit} aria-label={`Edit ${person.nickname}`} className="flex h-9 w-9 items-center justify-center rounded-lg text-gray-500 dark:text-gray-400">
            <Pencil size={14} />
          </button>
        </div>
      </header>

      {status && <p className="text-xs text-gray-700 dark:text-gray-300">{ruleSentence(rule, year, rules)}</p>}

      {status && rule.band === 'support' && (
        <div className="space-y-1.5">
          <div className="flex justify-between text-[11px] text-gray-600 dark:text-gray-300">
            <span>{yen(sent)} counted</span>
            <span>of {yen(target)}</span>
          </div>
          <div role="progressbar" aria-label={`${person.nickname}: sent so far`} aria-valuemin={0} aria-valuemax={target} aria-valuenow={sent} className="h-2 overflow-hidden rounded-full bg-gray-200 dark:bg-neutral-800">
            <div className={`h-full rounded-full ${pct >= 100 ? 'bg-emerald-500' : 'bg-indigo-500'}`} style={{ width: `${pct}%` }} />
          </div>
          {status.remaining > 0 && status.monthly > 0 && (
            <dl className="grid grid-cols-3 gap-2 text-center">
              <Stat label="Still needed" value={yen(status.remaining)} />
              <Stat label="Months left" value={String(monthsLeft(year))} />
              <Stat label="Send per month" value={yen(status.monthly)} />
            </dl>
          )}
        </div>
      )}

      {status && rule.band === 'proof' && (
        <p className="text-[11px] text-gray-600 dark:text-gray-300">
          {status.sent.counted.length} transfer{status.sent.counted.length === 1 ? '' : 's'} counted in {year}, {yen(sent)} in all.
        </p>
      )}

      {status?.note && <p className="text-xs text-gray-600 dark:text-gray-300">{status.note}</p>}

      {status?.missing.length > 0 && (
        <div className="space-y-1">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">What is missing</p>
          <ul className="space-y-1">
            {status.missing.map((m) => (
              <li key={m} className="flex gap-1.5 text-xs text-gray-800 dark:text-gray-200">
                <Circle size={12} className="mt-0.5 shrink-0 text-amber-500" /> {m}
              </li>
            ))}
          </ul>
        </div>
      )}
      {status?.status === 'ready' && (
        <p className="flex gap-1.5 text-xs text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 size={14} className="mt-0.5 shrink-0" /> Everything is in place for {year}.
        </p>
      )}

      <section className="space-y-1.5">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Documents</p>
        {slots.map((slot) => (
          <DocSlot
            key={slot}
            label={SLOT_LABEL[slot]}
            value={docs[slot]}
            link={{ person: person.id, slot }}
            kind={slot}
            personId={person.id}
            header={header(docs[slot])}
            canSkip={slot !== 'exception'}
          />
        ))}
      </section>

      <section className="space-y-1.5">
        <div className="flex items-center justify-between">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Sent in {year}</p>
          <button type="button" onClick={onLog} className="flex min-h-9 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
            <Plus size={13} /> Log a transfer
          </button>
        </div>
        {yearTransfers.length === 0 && <p className="text-[11px] text-gray-500 dark:text-gray-400">No transfers for {person.nickname} in {year}.</p>}
        {yearTransfers.map((t) => {
          const c = transferCount(t, person.id, year)
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => onReview(t)}
              className="flex w-full items-center justify-between gap-2 rounded-xl border border-gray-200 px-3 py-2 text-left dark:border-white/10"
            >
              <span className="min-w-0">
                <span className="block text-xs font-medium text-gray-900 dark:text-gray-100">
                  {sentDay(t)} · {yen(t.amountSent)}
                </span>
                <span className={`block text-[11px] ${c.counts ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-800 dark:text-amber-300'}`}>
                  {c.counts ? `Counts ${yen(c.amount)}${t.receiptFileId ? '' : ' · receipt missing'}` : c.reason}
                </span>
              </span>
              <ChevronRight size={14} className="shrink-0 text-gray-400" />
            </button>
          )
        })}
      </section>

      <section className="space-y-1.5">
        <div className="flex items-center justify-between">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Planned (not counted)</p>
          <button type="button" onClick={onPlan} className="flex min-h-9 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
            <Plus size={13} /> Plan
          </button>
        </div>
        {plans.length === 0 && <p className="text-[11px] text-gray-500 dark:text-gray-400">No plans. Plans never count until the money is really sent and logged.</p>}
        {plans.map((p) => (
          <div key={p.id} className="flex items-center justify-between gap-2 rounded-xl bg-gray-100 px-3 py-1.5 text-xs text-gray-700 dark:bg-neutral-800 dark:text-gray-300">
            <span>
              {p.on} · {yen(p.amount)}
              {p.note ? ` · ${p.note}` : ''}
            </span>
            <button type="button" onClick={() => onRemovePlan(p)} aria-label={`Remove the plan for ${p.on}`} className="flex h-8 w-8 items-center justify-center text-gray-500">
              <Trash2 size={13} />
            </button>
          </div>
        ))}
      </section>

      <BankDetails bank={person.bank} name={person.nickname} />
    </article>
  )
}

function Stat({ label, value }) {
  return (
    <div className="rounded-xl bg-gray-100 px-2 py-1.5 dark:bg-neutral-800">
      <dt className="text-[10px] text-gray-500 dark:text-gray-400">{label}</dt>
      <dd className="text-xs font-semibold text-gray-900 dark:text-white">{value}</dd>
    </div>
  )
}
