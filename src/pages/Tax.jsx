import { useMemo, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { noRulesWarning, rulesFor } from '../lib/tax/rules'
import { japanYear, yearChoices } from '../lib/tax/years'
import { touchSession } from '../lib/tax/taxSession'
import VaultGate from '../components/tax/VaultGate'
import FamilyTab from '../components/tax/FamilyTab'
import OverviewTab from '../components/tax/OverviewTab'
import PayslipsTab from '../components/tax/PayslipsTab'
import CalculatorTab from '../components/tax/CalculatorTab'
import SaveMoreTab from '../components/tax/SaveMoreTab'
import LearnTab from '../components/tax/LearnTab'
import TaxDataTools from '../components/tax/TaxDataTools'
import { useTaxYear } from '../components/tax/useTaxYear'
import { useCollection } from '../hooks/useCollection'
import { slipsFrom, yearFigures } from '../lib/tax/yearFigures'

const TABS = [
  ['overview', 'Overview'],
  ['family', 'Family'],
  ['payslips', 'Payslips'],
  ['calculator', 'Calculator'],
  ['save', 'Save more'],
  ['learn', 'Learn'],
]

// One year's data for the sections that only read. It lives inside the open
// vault, so it is loaded once and shared as you move between sections.
function Sections({ tab, year, rules, onTab }) {
  const data = useTaxYear(year, rules)
  if (tab === 'overview') {
    return (
      <div className="space-y-4">
        <OverviewTab year={year} rules={rules} data={data} onTab={onTab} />
        <TaxDataTools />
      </div>
    )
  }
  if (tab === 'save') {
    if (data.loading) return null
    const input = data.summary.ok ? data.summary.input : { gross: 0, socialInsurance: 0, dependents: [] }
    return <SaveMoreTab year={year} rules={rules} input={input} />
  }
  if (tab === 'payslips') return <PayslipsTab year={year} data={data} />
  if (tab === 'calculator') return <CalculatorTab year={year} rules={rules} data={data} />
  return null
}

// Learn explains the rules with your own pay as the example. It needs no
// family details, so it opens without the vault.
function Learn({ year, rules }) {
  const income = useCollection('income')
  const input = useMemo(() => {
    const f = yearFigures(slipsFrom(income.data), year)
    return { gross: f.taxable, socialInsurance: f.social, dependents: [] }
  }, [income.data, year])
  return <LearnTab year={year} rules={rules} input={input} />
}

export default function Tax() {
  const [year, setYear] = useState(() => japanYear())
  const [tab, setTab] = useState('overview')
  const rules = rulesFor(year)

  return (
    // Any tap or key press on this page keeps the vault open for another 5 minutes.
    <div className="space-y-5 pb-16 lg:pb-0" onPointerDown={touchSession} onKeyDown={touchSession}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-white">Tax</h1>
          <p className="text-xs text-gray-400">Your tax, family support and deadlines for one tax year.</p>
        </div>
        <select value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Tax year" className="input min-h-10 w-auto shrink-0 py-1.5 text-sm">
          {yearChoices().map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
      </div>

      <div role="group" aria-label="Tax sections" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={tab === key}
            onClick={() => setTab(key)}
            className={`min-h-10 shrink-0 rounded-full px-3.5 text-xs font-semibold transition-transform active:scale-95 touch-manipulation ${
              tab === key
                ? 'bg-indigo-600 text-white dark:bg-indigo-500'
                : 'border border-gray-300/60 bg-gray-100 text-gray-700 dark:border-transparent dark:bg-neutral-800 dark:text-gray-300'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {!rules && (
        <p role="alert" className="flex gap-2 rounded-xl bg-amber-500/10 px-3 py-2.5 text-xs text-amber-800 dark:text-amber-300">
          <AlertTriangle size={15} className="mt-0.5 shrink-0" /> {noRulesWarning(year)}
        </p>
      )}

      {tab === 'learn' ? (
        <Learn year={year} rules={rules} />
      ) : (
        <VaultGate>
          {tab === 'family' ? <FamilyTab year={year} rules={rules} /> : <Sections tab={tab} year={year} rules={rules} onTab={setTab} />}
        </VaultGate>
      )}

      <p className="border-t border-gray-200 pt-3 text-[11px] text-gray-500 dark:border-white/10 dark:text-gray-400">
        Estimates only. Confirm important decisions with the tax office or a licensed tax accountant.
      </p>
    </div>
  )
}
