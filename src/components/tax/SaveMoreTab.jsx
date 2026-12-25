import { useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, ChevronDown, CircleHelp, ExternalLink, Info, OctagonAlert, XCircle } from 'lucide-react'
import { useSettings } from '../../hooks/useSettings'
import { NEVER_DO, NEVER_DO_CONSEQUENCE, fiveYearCounter, saveMoreCards } from '../../lib/tax/saveMore'
import { todayInJapan, yen } from './labels'

// The Save more sub-tab: legal ways to pay less, biggest yearly saving first.
// Every figure is an estimate worked out by lib/tax/saveMore from the year's
// rules. `input` is { gross, socialInsurance, dependents }; gross is 0 until
// payslips are added.
export default function SaveMoreTab({ year, rules, input }) {
  const { settings, save } = useSettings()
  const saved = settings?.tax?.arrivalDate || ''
  const [typed, setTyped] = useState(null)
  const [saveError, setSaveError] = useState('')
  const arrivalDate = typed ?? saved
  const today = todayInJapan()

  const cards = useMemo(() => saveMoreCards({ year, rules, input: input || {}, arrivalDate, today }), [year, rules, input, arrivalDate, today])
  if (!rules) return null

  const counter = fiveYearCounter(arrivalDate, today, rules)
  const hasPay = Number(input?.gross) > 0

  const changeArrival = (value) => {
    setTyped(value)
    setSaveError('')
    // `tax` is saved whole, so keep whatever else is stored under it.
    Promise.resolve()
      .then(() => save({ tax: { ...settings?.tax, arrivalDate: value } }))
      .catch(() => setSaveError('Could not save the date. Try again.'))
  }

  return (
    <div className="space-y-4">
      {!hasPay && (
        <p className="flex gap-2 rounded-xl bg-indigo-500/10 px-3 py-2.5 text-xs text-indigo-800 dark:text-indigo-200">
          <Info size={15} className="mt-0.5 shrink-0" /> Your savings in yen appear here after you add payslips for {year}. The ideas below still apply.
        </p>
      )}

      <div className="card space-y-2 p-4">
        <label htmlFor="tax-arrival-date" className="block text-xs font-semibold text-gray-900 dark:text-white">
          Day I arrived in Japan
        </label>
        <input id="tax-arrival-date" type="date" max={today} value={arrivalDate} onChange={(e) => changeArrival(e.target.value)} className="input" />
        {counter ? (
          <p className={`flex gap-1.5 text-xs ${counter.underFive ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-800 dark:text-amber-300'}`}>
            {counter.underFive ? <CheckCircle2 size={14} className="mt-0.5 shrink-0" /> : <AlertTriangle size={14} className="mt-0.5 shrink-0" />}
            <span>
              {counter.yearsText} in Japan ({counter.daysInJapan.toLocaleString('en-US')} days).{' '}
              {counter.underFive
                ? `The ${counter.limitYears}-year mark is ${counter.endsOn} (${counter.daysLeft.toLocaleString('en-US')} days left).`
                : `The ${counter.limitYears}-year mark passed on ${counter.endsOn}.`}
            </span>
          </p>
        ) : (
          <p className="text-[11px] text-gray-500 dark:text-gray-400">Used for the {rules.saving.nonPermanentResident.value.years}-year rule below. Count from your first day living in Japan.</p>
        )}
        {saveError && (
          <p role="alert" className="flex gap-1.5 text-xs text-red-700 dark:text-red-300">
            <XCircle size={14} className="mt-0.5 shrink-0" /> {saveError}
          </p>
        )}
      </div>

      <div className="space-y-3">
        {cards.map((card) => (
          <SaveCard key={card.id} card={card} hasPay={hasPay} />
        ))}
      </div>

      <section aria-label="Never do this" className="space-y-2 rounded-2xl border border-red-500/40 bg-red-500/10 p-4">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold text-red-700 dark:text-red-300">
          <OctagonAlert size={16} className="shrink-0" /> Never do this
        </h3>
        <ul className="space-y-1.5">
          {NEVER_DO.map((item) => (
            <li key={item} className="flex gap-1.5 text-xs text-red-800 dark:text-red-200">
              <XCircle size={13} className="mt-0.5 shrink-0" /> {item}
            </li>
          ))}
        </ul>
        <p className="text-xs text-red-800 dark:text-red-200">{NEVER_DO_CONSEQUENCE}</p>
      </section>
    </div>
  )
}

const ELIGIBLE = {
  true: { label: 'You can use this', style: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300', Icon: CheckCircle2 },
  null: { label: 'Check first', style: 'bg-amber-500/15 text-amber-800 dark:text-amber-300', Icon: CircleHelp },
  false: { label: 'Not for you now', style: 'bg-red-500/15 text-red-700 dark:text-red-300', Icon: XCircle },
}

function SaveCard({ card, hasPay }) {
  const [open, setOpen] = useState(false)
  const badge = ELIGIBLE[String(card.eligible.ok)]
  const detailsId = `save-${card.id}-details`

  return (
    <article aria-label={card.title} className="card space-y-3 p-4">
      <header className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-gray-900 dark:text-white">{card.title}</h3>
          {card.jp && (
            <p lang="ja" className="text-[11px] text-gray-500 dark:text-gray-400">
              {card.jp}
            </p>
          )}
        </div>
        <span className={`flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ${badge.style}`}>
          <badge.Icon size={12} /> {badge.label}
        </span>
      </header>

      <p className="text-xs text-gray-700 dark:text-gray-300">{card.what}</p>

      <dl className="grid grid-cols-2 gap-2">
        <Figure label="Yearly saving" value={card.saving != null ? yen(card.saving) : hasPay ? 'No figure' : 'After payslips'} estimate={card.saving != null} sub={card.savingLabel} />
        <Figure label="Cash to lock up or spend" value={card.cash != null ? yen(card.cash) : '—'} estimate={card.cash != null} sub={card.cashLabel} />
      </dl>

      {card.unverified && (
        <p className="flex gap-1.5 text-[11px] text-amber-800 dark:text-amber-300">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" /> Confirm with the tax office: a rule behind this figure is not yet checked on an official page.
        </p>
      )}

      <button
        type="button"
        aria-expanded={open}
        aria-controls={detailsId}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-9 items-center gap-1 rounded-lg text-[11px] font-semibold text-indigo-700 dark:text-indigo-300"
      >
        <ChevronDown size={14} className={`transition-transform ${open ? 'rotate-180' : ''}`} /> {open ? 'Show less' : 'Show more'}
      </button>

      {open && (
        <div id={detailsId} className="space-y-3">
          <Detail title="Can I use it?" text={card.eligible.text} />
          <Detail title="Risk" text={card.risk} />
          <Detail title="Deadline" text={card.deadline} />
          <div className="space-y-1">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Steps</p>
            <ol className="list-decimal space-y-1 pl-4 text-xs text-gray-800 dark:text-gray-200">
              {card.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </div>
          {card.notes.length > 0 && (
            <ul className="space-y-1">
              {card.notes.map((note) => (
                <li key={note} className="flex gap-1.5 text-xs text-gray-600 dark:text-gray-300">
                  <Info size={12} className="mt-0.5 shrink-0" /> {note}
                </li>
              ))}
            </ul>
          )}
          <a href={card.link} target="_blank" rel="noopener noreferrer" className="flex min-h-9 items-center gap-1 text-[11px] font-semibold text-indigo-700 underline dark:text-indigo-300">
            <ExternalLink size={12} className="shrink-0" /> Official page
          </a>
        </div>
      )}
    </article>
  )
}

function Figure({ label, value, estimate, sub }) {
  return (
    <div className="min-w-0 rounded-xl bg-gray-100 px-2.5 py-2 dark:bg-neutral-800">
      <dt className="text-[10px] text-gray-500 dark:text-gray-400">
        {label}
        {estimate && ' · Estimate'}
      </dt>
      <dd className="text-sm font-semibold text-gray-900 dark:text-white">{value}</dd>
      {sub && <dd className="text-[10px] leading-snug text-gray-500 dark:text-gray-400">{sub}</dd>}
    </div>
  )
}

function Detail({ title, text }) {
  return (
    <div className="space-y-0.5">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">{title}</p>
      <p className="text-xs text-gray-800 dark:text-gray-200">{text}</p>
    </div>
  )
}
