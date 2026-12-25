import { useMemo, useState } from 'react'
import { ChevronDown, ExternalLink, Info } from 'lucide-react'
import { useSettings } from '../../hooks/useSettings'
import { learnTopics } from '../../lib/tax/learn'
import { allRules } from '../../lib/tax/rules'
import { todayInJapan } from './labels'

const STATUS_TEXT = { official: 'Official page', derived: 'Worked out from official figures', unverified: 'Not yet checked: confirm with the tax office' }
const STATUS_STYLE = {
  official: 'text-emerald-700 dark:text-emerald-300',
  derived: 'text-gray-600 dark:text-gray-300',
  unverified: 'text-amber-800 dark:text-amber-300',
}

// The Learn sub-tab: one idea at a time, in plain words, with a small picture
// and an example. Content and numbers come from lib/tax/learn and the year's
// rules. `input` is { gross, socialInsurance, dependents }.
export default function LearnTab({ year, rules, input }) {
  const { settings } = useSettings()
  const arrivalDate = settings?.tax?.arrivalDate || ''
  const today = todayInJapan()
  const [openId, setOpenId] = useState(null)
  const topics = useMemo(() => learnTopics({ year, rules, input, arrivalDate, today }), [year, rules, input, arrivalDate, today])
  const sources = useMemo(() => allRules(rules), [rules])
  if (!rules) return null

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        {topics.map((topic) => (
          <Topic key={topic.id} topic={topic} open={openId === topic.id} onToggle={() => setOpenId((id) => (id === topic.id ? null : topic.id))} />
        ))}
      </div>

      <section aria-label="Sources" className="card space-y-2 p-4">
        <h3 className="text-sm font-semibold text-gray-900 dark:text-white">Sources</h3>
        <p className="text-[11px] text-gray-500 dark:text-gray-400">
          Every number on the Tax tab, the page it was read from, and the day it was checked. {sources.length} rules for {year}.
        </p>
        <ul className="divide-y divide-gray-200 dark:divide-white/10">
          {sources.map(([path, rule]) => (
            <li key={path} className="space-y-0.5 py-2">
              <p className="break-all text-xs font-medium text-gray-900 dark:text-gray-100">{path}</p>
              <p className="text-[11px] text-gray-500 dark:text-gray-400">
                Tax year {rule.year} · checked {rule.checked} · <span className={STATUS_STYLE[rule.status]}>{STATUS_TEXT[rule.status]}</span>
              </p>
              {rule.sources.map((url) => (
                <a key={url} href={url} target="_blank" rel="noopener noreferrer" className="block break-all text-[11px] text-indigo-700 underline dark:text-indigo-300">
                  {url}
                </a>
              ))}
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}

function Topic({ topic, open, onToggle }) {
  const panelId = `learn-${topic.id}`
  return (
    <section className="card">
      <h3>
        <button type="button" aria-expanded={open} aria-controls={panelId} onClick={onToggle} className="flex min-h-12 w-full items-center justify-between gap-2 px-4 py-2 text-left">
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-gray-900 dark:text-white">{topic.title}</span>
            <span lang="ja" className="block text-[11px] font-normal text-gray-500 dark:text-gray-400">
              {topic.jp}
            </span>
          </span>
          <ChevronDown size={16} className={`shrink-0 text-gray-500 transition-transform dark:text-gray-400 ${open ? 'rotate-180' : ''}`} />
        </button>
      </h3>
      {open && (
        <div id={panelId} role="region" aria-label={topic.title} className="space-y-3 px-4 pb-4">
          {topic.body.map((p) => (
            <p key={p} className="text-xs text-gray-700 dark:text-gray-300">
              {p}
            </p>
          ))}
          <Picture picture={topic.picture} />
          <Example example={topic.example} />
          <a href={topic.link} target="_blank" rel="noopener noreferrer" className="flex min-h-9 items-center gap-1 text-[11px] font-semibold text-indigo-700 underline dark:text-indigo-300">
            <ExternalLink size={12} className="shrink-0" /> Official page
          </a>
        </div>
      )}
    </section>
  )
}

function Picture({ picture }) {
  return (
    <figure className="space-y-2 rounded-xl bg-gray-100 p-3 dark:bg-neutral-800">
      <figcaption className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">{picture.title}</figcaption>
      {picture.type === 'bars' && <Bars bars={picture.bars} />}
      {picture.type === 'steps' && <Steps steps={picture.steps} />}
      {picture.type === 'boxes' && <Boxes boxes={picture.boxes} />}
    </figure>
  )
}

function Bars({ bars }) {
  const max = Math.max(...bars.map((b) => b.value), 0) || 1
  return (
    <ul className="space-y-1.5">
      {bars.map((b) => (
        <li key={b.label} className="space-y-0.5">
          <div className="flex justify-between gap-2 text-[11px] text-gray-700 dark:text-gray-200">
            <span className="min-w-0">
              {b.label}
              {b.you && <span className="font-semibold text-emerald-700 dark:text-emerald-300"> · you</span>}
            </span>
            <span className="shrink-0 font-semibold">{b.text}</span>
          </div>
          <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-gray-200 dark:bg-neutral-700">
            <div className={`h-full rounded-full ${b.you ? 'bg-emerald-500' : 'bg-indigo-500'}`} style={{ width: `${Math.max(2, Math.round((b.value / max) * 100))}%` }} />
          </div>
        </li>
      ))}
    </ul>
  )
}

// A short timeline: one dot per step, joined by a line.
function Steps({ steps }) {
  return (
    <ol>
      {steps.map((step, i) => (
        <li key={step.label} className="flex gap-2">
          <svg aria-hidden="true" width="14" viewBox="0 0 14 40" preserveAspectRatio="xMidYMin slice" className="w-3.5 shrink-0 self-stretch text-indigo-500">
            {i < steps.length - 1 && <line x1="7" y1="12" x2="7" y2="400" stroke="currentColor" strokeWidth="2" opacity="0.4" />}
            <circle cx="7" cy="7" r="5" fill={step.mark ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" />
          </svg>
          <div className="min-w-0 pb-2">
            <p className="text-[11px] font-semibold text-gray-900 dark:text-white">{step.label}</p>
            <p className="text-[11px] text-gray-600 dark:text-gray-300">{step.text}</p>
          </div>
        </li>
      ))}
    </ol>
  )
}

function Boxes({ boxes }) {
  return (
    <dl className="grid grid-cols-2 gap-1.5">
      {boxes.map((b) => (
        <div key={b.label} className="min-w-0 rounded-lg border border-gray-300 bg-white px-2 py-1.5 dark:border-white/10 dark:bg-neutral-900">
          <dt className="text-[10px] text-gray-600 dark:text-gray-300">
            {b.label}
            <span lang="ja" className="block text-[10px] text-gray-500 dark:text-gray-400">
              {b.jp}
            </span>
          </dt>
          <dd className="text-xs font-semibold text-gray-900 dark:text-white">{b.value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Example({ example }) {
  return (
    <div className="space-y-1.5 rounded-xl border border-gray-200 p-3 dark:border-white/10">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
        {example.madeUp ? 'Made-up example (no payslips yet)' : 'With your numbers'} · Estimate
      </p>
      {example.lines.length > 0 && (
        <dl className="space-y-1">
          {example.lines.map((line) => (
            <div key={line.label} className="flex justify-between gap-3 text-xs">
              <dt className="min-w-0 text-gray-700 dark:text-gray-300">{line.label}</dt>
              <dd className="shrink-0 font-semibold text-gray-900 dark:text-white">{line.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {example.note && (
        <p className="flex gap-1.5 text-[11px] text-gray-600 dark:text-gray-300">
          <Info size={12} className="mt-0.5 shrink-0" /> {example.note}
        </p>
      )}
    </div>
  )
}
