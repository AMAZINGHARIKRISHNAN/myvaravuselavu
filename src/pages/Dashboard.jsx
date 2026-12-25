import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { format } from 'date-fns'
import { CalendarClock, ChevronLeft, ChevronRight, ImagePlus, LifeBuoy, Plus, Sparkles } from 'lucide-react'
import { useCollection } from '../hooks/useCollection'
import { useSettings } from '../hooks/useSettings'
import { useAnimatedNumber } from '../hooks/useAnimatedNumber'
import { useRecurring } from '../hooks/useRecurring'
import { useToday } from '../hooks/useToday'
import { useToast } from '../context/ToastContext'
import { monthRange } from '../lib/dateRanges'
import { formatJPY, formatPercent } from '../lib/format'
import { sumIn, sumByCategory, monthTotals, sentHome, HOME_COUNTRY } from '../lib/money'
import { computeSafeToSpend } from '../lib/planning'
import { aiEnabled, hasApiKey } from '../lib/ai'
import { nextPayDate } from '../lib/salary'
import { spendingStats, categoryBreakdown, daysBetween } from '../lib/dashboardStats'
import MonthHero from '../components/dashboard/MonthHero'
import SpendingCard from '../components/dashboard/SpendingCard'
import TopCategories from '../components/dashboard/TopCategories'
import MonthlyReportCard from '../components/dashboard/MonthlyReportCard'
import RateBanner from '../components/dashboard/RateBanner'
import GlanceStrip from '../components/dashboard/GlanceStrip'
import AccountsCard from '../components/dashboard/AccountsCard'
import BuildStamp from '../components/dashboard/BuildStamp'
import BudgetProgress from '../components/dashboard/BudgetProgress'
import QuickRepeat from '../components/dashboard/QuickRepeat'
import RecurringDue from '../components/dashboard/RecurringDue'
import MonthlyFound from '../components/dashboard/MonthlyFound'
import BackupReminder from '../components/dashboard/BackupReminder'
import CommuteDue from '../components/commute/CommuteDue'
import ShareSummaryButton from '../components/dashboard/ShareSummaryButton'
import ImageReportButton from '../components/dashboard/ImageReportButton'
import FriendPLCard from '../components/dashboard/FriendPLCard'
import ReviewBanner from '../components/dashboard/ReviewBanner'
import SalaryDayCard from '../components/dashboard/SalaryDayCard'
import OnboardingChecklist from '../components/dashboard/OnboardingChecklist'
import QuickAdd from '../components/entry/QuickAdd'
import EntryFlow from '../components/entry/EntryFlow'
import ReceiptCapture from '../components/entry/ReceiptCapture'
import DescribeSheet from '../components/entry/DescribeSheet'
import MoveMoneySheet from '../components/entry/MoveMoneySheet'
import FloatingActionButton from '../components/ui/FloatingActionButton'
import Skeleton from '../components/ui/Skeleton'
import CollapsibleSection from '../components/ui/CollapsibleSection'

const BUDGET_ALERTS_KEY = 'vs_budget_alerted'

// The small buttons under Quick Add.
const PILL =
  'flex min-h-9 items-center gap-2 rounded-full border border-indigo-300/30 bg-indigo-300/10 px-3 py-1.5 text-xs font-semibold text-indigo-200 hover:bg-indigo-300/20'

function greetingFor(hour) {
  if (hour < 5) return 'Up late'
  if (hour < 12) return 'Good morning'
  if (hour < 17) return 'Good afternoon'
  return 'Good evening'
}

// Home, in reading order:
//   1. which month, and when the salary lands
//   2. the month in one card — kept, where income went, safe to spend
//   3. log something (quick add, repeat chips) and anything that needs you
//   4. the numbers: spending pace, categories, budgets, accounts
//   5. reports and sharing, folded away
// Every figure is computed once, here or in lib/dashboardStats.js; the cards
// only draw what they are handed.
export default function Dashboard() {
  const [monthOffset, setMonthOffset] = useState(0)
  // `today` changes once a day, so an installed PWA left open over midnight
  // rolls onto the new day (and month) without a reload.
  const today = useToday()
  const month = useMemo(() => monthRange(monthOffset, today), [monthOffset, today])
  const prevMonth = useMemo(() => monthRange(monthOffset + 1, today), [monthOffset, today])
  const isCurrentMonth = monthOffset === 0

  const { settings, loading: settingsLoading } = useSettings()
  const emergencyGoal = settings?.emergencyFundGoal || 0
  // All-time listeners only exist to feed the emergency fund tracker.
  const emergencyEnabled = !settingsLoading && emergencyGoal > 0

  const income = useCollection('income', { dateRange: month })
  const expenses = useCollection('expenses', { dateRange: month })
  const transfers = useCollection('transfers', { dateRange: month })
  const prevIncome = useCollection('income', { dateRange: prevMonth })
  const prevExpenses = useCollection('expenses', { dateRange: prevMonth })
  const prevTransfers = useCollection('transfers', { dateRange: prevMonth })
  const allTimeIncome = useCollection('income', { enabled: emergencyEnabled })
  const allTimeExpenses = useCollection('expenses', { enabled: emergencyEnabled })
  const allTimeTransfers = useCollection('transfers', { enabled: emergencyEnabled })
  // Friend names, so "lent 5000" in Quick Add can offer them as a tap.
  const friendPurchases = useCollection('friendPurchases')
  const recurring = useRecurring()
  const { toast } = useToast()

  const [showEntry, setShowEntry] = useState(false)
  // A receipt already read by "Scan receipt", for the sheet to open with.
  const [entryReceipt, setEntryReceipt] = useState(null)
  const [showDescribe, setShowDescribe] = useState(false)
  // Only offered when it can work: a saved key and the switch on.
  const canDescribe = hasApiKey() && aiEnabled('entry')
  // null = closed; an object = open, carrying what the entry flow already knew.
  const [showMove, setShowMove] = useState(null)

  // Home-screen shortcut: /?action=add opens the entry sheet straight away,
  // then the param is dropped so a refresh does not reopen it.
  const [searchParams, setSearchParams] = useSearchParams()
  useEffect(() => {
    if (searchParams.get('action') === 'add') {
      setShowEntry(true)
      setSearchParams({}, { replace: true })
    }
  }, [searchParams, setSearchParams])

  const knownFriends = useMemo(
    () => Array.from(new Set(friendPurchases.data.map((f) => f.friend).filter(Boolean))).sort(),
    [friendPurchases.data]
  )
  // What quick add and the repeat chips learn habits from: two months of
  // spending the page already holds.
  const recentExpenses = useMemo(
    () => [...expenses.data, ...prevExpenses.data],
    [expenses.data, prevExpenses.data]
  )

  // The month's headline numbers. Yen only — rupee spending is shown beside
  // the yen, never added into it.
  // Accounts decide which transfers were money sent home and which were moves
  // inside one currency, so they go into every transfer total.
  const accounts = useMemo(() => settings?.accounts || [], [settings?.accounts])
  const totals = useMemo(
    () => monthTotals({ income: income.data, expenses: expenses.data, transfers: transfers.data, accounts }),
    [income.data, expenses.data, transfers.data, accounts]
  )
  const prevTotals = useMemo(
    () =>
      monthTotals({ income: prevIncome.data, expenses: prevExpenses.data, transfers: prevTransfers.data, accounts }),
    [prevIncome.data, prevExpenses.data, prevTransfers.data, accounts]
  )
  const inrExpenses = useMemo(() => sumIn(expenses.data, 'IN'), [expenses.data])
  const savingsRate = totals.savingsRate ?? NaN
  const animatedNetSavings = useAnimatedNumber(totals.saved)

  const stats = useMemo(
    () => spendingStats({ expenses: expenses.data, prevExpenses: prevExpenses.data, month, today }),
    [expenses.data, prevExpenses.data, month, today]
  )
  const breakdown = useMemo(
    () => categoryBreakdown({ expenses: expenses.data, prevExpenses: prevExpenses.data }),
    [expenses.data, prevExpenses.data]
  )
  // Budgets are set in yen, so rupee spending never eats into them.
  const spendByCategory = useMemo(() => sumByCategory(expenses.data), [expenses.data])

  // Safe to spend: expected income minus the savings target, what has already
  // gone, and yen recurring items still due this month — spread over the days
  // left. Recurring transfers are always yen; a recurring expense in rupees is
  // other money and does not come out of this.
  const monthKey = format(today, 'yyyy-MM')
  const upcomingRecurring = recurring.data
    .filter(
      (r) =>
        r.active &&
        r.lastGeneratedMonth !== monthKey &&
        (r.kind === 'transfer' || (r.kind === 'expense' && (r.country || HOME_COUNTRY) === HOME_COUNTRY))
    )
    .reduce((sum, r) => sum + (r.amount || 0) + (r.kind === 'transfer' ? r.fee || 0 : 0), 0)
  const expectedIncome = Math.max(totals.income, settings?.salaryAmount || 0)
  const safeToSpend =
    isCurrentMonth && expectedIncome > 0
      ? computeSafeToSpend({
          expectedIncome,
          savingsTarget: settings?.monthlySavingsTarget || 0,
          spent: totals.expenses + totals.transfers,
          upcoming: upcomingRecurring,
          now: today,
        })
      : null

  // Holiday-adjusted, so the countdown agrees with the salary-day card.
  const salaryInDays =
    settings?.salaryAmount > 0 ? daysBetween(today, nextPayDate(settings, today)) : null

  // Emergency fund: all-time net savings against the goal set in Settings.
  const allTimeSaved =
    sumIn(allTimeIncome.data) -
    sumIn(allTimeExpenses.data) -
    sentHome(allTimeTransfers.data, accounts).reduce((sum, r) => sum + (r.amountSent || 0), 0)
  const emergencyProgress = emergencyGoal > 0 ? allTimeSaved / emergencyGoal : 0
  const emergencyLoading =
    settingsLoading || allTimeIncome.loading || allTimeExpenses.loading || allTimeTransfers.loading

  // Budget alerts: newly crossed categories batched into one toast per level,
  // once per month. Remembered for the session so navigating back does not
  // replay them.
  useEffect(() => {
    if (!isCurrentMonth || !settings?.budgets) return
    let alerted
    try {
      alerted = new Set(JSON.parse(sessionStorage.getItem(BUDGET_ALERTS_KEY) || '[]'))
    } catch {
      alerted = new Set()
    }
    const newOver = []
    const newNear = []
    for (const [category, cap] of Object.entries(settings.budgets)) {
      if (!(cap > 0)) continue
      const ratio = (spendByCategory[category] || 0) / cap
      const level = ratio >= 1 ? 'over' : ratio >= 0.9 ? 'near' : null
      if (!level) continue
      const key = `${monthKey}-${category}-${level}`
      if (alerted.has(key)) continue
      alerted.add(key)
      ;(level === 'over' ? newOver : newNear).push(category)
    }
    if (newOver.length > 0 || newNear.length > 0) {
      try {
        sessionStorage.setItem(
          BUDGET_ALERTS_KEY,
          JSON.stringify([...alerted].filter((k) => k.startsWith(monthKey)))
        )
      } catch {
        // Private mode: the alert may repeat, which is harmless.
      }
    }
    if (newOver.length > 0) toast(`⚠️ Over budget: ${newOver.join(', ')}`)
    if (newNear.length > 0) toast(`⚠️ Near budget: ${newNear.join(', ')}`)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spendByCategory, settings?.budgets, isCurrentMonth, monthKey])

  // Last month's top category, for the report card — yen only, like every
  // other figure on this screen.
  const prevTopCategory = useMemo(() => {
    const byCat = sumByCategory(prevExpenses.data)
    return Object.entries(byCat).sort((a, b) => b[1] - a[1])[0]?.[0]
  }, [prevExpenses.data])

  const loadingMonth = income.loading || expenses.loading || transfers.loading

  return (
    <div className="flex min-w-0 flex-col gap-4 pb-4 lg:pb-0">
      {/* 1. Which month, and payday. */}
      <header className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-gray-400">
            <span>
              {greetingFor(new Date().getHours())} · {format(today, 'EEE d MMM')}
            </span>
            {salaryInDays !== null && (
              <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/15 px-2 py-0.5 font-semibold text-indigo-300">
                <CalendarClock size={12} aria-hidden="true" />
                {salaryInDays === 0 ? 'Salary today' : `Salary in ${salaryInDays} day${salaryInDays === 1 ? '' : 's'}`}
              </span>
            )}
          </p>
          <h1 key={month.key} className="mt-1 truncate text-2xl font-bold tracking-tight text-white animate-[toast-in_0.2s_ease-out]">
            {month.label}
          </h1>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {!isCurrentMonth && (
            <button
              type="button"
              aria-label="Reset month view"
              onClick={() => setMonthOffset(0)}
              className="btn-ghost min-h-11 px-3 text-xs"
            >
              This month
            </button>
          )}
          <button
            type="button"
            onClick={() => setMonthOffset((o) => o + 1)}
            className="flex h-11 w-11 items-center justify-center rounded-full border border-white/10 bg-white/5 text-gray-300 transition-transform active:scale-90 touch-manipulation"
            aria-label="Previous month"
          >
            <ChevronLeft size={18} />
          </button>
          <button
            type="button"
            disabled={isCurrentMonth}
            onClick={() => setMonthOffset((o) => Math.max(o - 1, 0))}
            className="flex h-11 w-11 items-center justify-center rounded-full border border-white/10 bg-white/5 text-gray-300 transition-transform active:scale-90 disabled:opacity-30 touch-manipulation"
            aria-label="Next month"
          >
            <ChevronRight size={18} />
          </button>
        </div>
      </header>

      <div className="home-card-flow">
        {/* 2. The month in one card. */}
        {loadingMonth ? (
          <Skeleton className="h-72 w-full" />
        ) : (
          <MonthHero
            monthLabel={month.label}
            isCurrentMonth={isCurrentMonth}
            netSavings={animatedNetSavings}
            savingsRate={savingsRate}
            income={totals.income}
            expenses={totals.expenses}
            transfers={totals.transfers}
            inrExpenses={inrExpenses}
            prev={prevTotals}
            safeToSpend={safeToSpend}
          />
        )}

        {/* 3. Log something, and whatever needs attention. Each of these
            renders nothing when there is nothing to say. */}
        {isCurrentMonth && (
          <div className="flex min-w-0 flex-col gap-2">
            <QuickAdd history={recentExpenses} friends={knownFriends} />
            <div className="flex flex-wrap gap-2">
              {canDescribe && (
                <button type="button" onClick={() => setShowDescribe(true)} className={PILL}>
                  <Sparkles size={14} aria-hidden="true" />
                  Describe it with AI
                </button>
              )}
              <ReceiptCapture
                variant="pill"
                className={PILL}
                onDraft={(draft) => {
                  setEntryReceipt(draft)
                  setShowEntry(true)
                }}
              />
              <Link to="/import" className={PILL}>
                <ImagePlus size={14} aria-hidden="true" />
                Import screenshots
              </Link>
            </div>
            <QuickRepeat recentExpenses={recentExpenses} />
          </div>
        )}
        {isCurrentMonth && <ReviewBanner />}
        {isCurrentMonth && <SalaryDayCard />}
        {isCurrentMonth && <CommuteDue />}
        {isCurrentMonth && <RecurringDue />}
        {isCurrentMonth && <MonthlyFound />}
        {isCurrentMonth && <BackupReminder />}
        {isCurrentMonth && <OnboardingChecklist settings={settings} />}
        <RateBanner transfers={[...transfers.data, ...prevTransfers.data]} accounts={accounts} />
        <GlanceStrip />

        {/* 4. The numbers. */}
        {loadingMonth ? (
          <Skeleton className="h-64 w-full" />
        ) : (
          <SpendingCard
            stats={stats}
            isCurrentMonth={isCurrentMonth}
            monthLabel={month.label}
            prevLabel={format(prevMonth.start, 'MMMM')}
          />
        )}
        {!loadingMonth && <TopCategories breakdown={breakdown} />}
        <BudgetProgress budgets={settings?.budgets} spendByCategory={spendByCategory} />
        <AccountsCard />

        {emergencyGoal > 0 &&
          (emergencyLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : (
            <section className="card space-y-2 p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-2.5 text-sm font-semibold text-gray-900 dark:text-gray-100">
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400">
                    <LifeBuoy size={14} aria-hidden="true" />
                  </span>
                  Emergency fund
                </h2>
                <span className="text-xs tabular-nums text-gray-500 dark:text-gray-400">
                  {formatJPY(allTimeSaved)} / {formatJPY(emergencyGoal)}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-gray-100 dark:bg-neutral-800">
                <div
                  className="h-full rounded-full bg-emerald-500 animate-[progress-fill_0.7s_ease-out] transition-all duration-500"
                  style={{ width: `${Math.min(100, Math.max(0, emergencyProgress * 100))}%` }}
                />
              </div>
              <p className="text-[11px] text-gray-500 dark:text-gray-400">
                {formatPercent(emergencyProgress)} of goal saved all-time
              </p>
            </section>
          ))}

        {/* 5. Reports and sharing, folded away until wanted. */}
        <CollapsibleSection title="Reports & sharing" subtitle="Last month's report card, friend deals and image exports">
          {isCurrentMonth && (
            <MonthlyReportCard
              monthKey={prevMonth.key}
              monthLabel={prevMonth.label}
              income={prevTotals.income}
              expenses={prevTotals.expenses}
              transfers={prevTotals.transfers}
              savingsRate={prevTotals.savingsRate ?? NaN}
              topCategory={prevTopCategory}
            />
          )}
          <FriendPLCard />
          <div className="flex flex-wrap gap-2 rounded-xl bg-indigo-600 p-3">
            <ShareSummaryButton
              monthLabel={month.label}
              income={totals.income}
              expenses={totals.expenses}
              transfers={totals.transfers}
              savingsRate={savingsRate}
            />
            <ImageReportButton
              monthLabel={month.label}
              income={totals.income}
              expenses={totals.expenses}
              transfers={totals.transfers}
              savingsRate={savingsRate}
              spendByCategory={spendByCategory}
            />
          </div>
        </CollapsibleSection>
      </div>

      {/* Which build this device is running: an installed PWA updates
          separately from a deploy, and this makes the difference visible. */}
      <BuildStamp />

      {isCurrentMonth && (
        <FloatingActionButton
          label="Add expense"
          icon={<Plus size={26} aria-hidden="true" />}
          onClick={() => setShowEntry(true)}
        />
      )}

      {showMove && <MoveMoneySheet initial={showMove} onClose={() => setShowMove(null)} />}

      {showDescribe && <DescribeSheet onClose={() => setShowDescribe(false)} />}

      {showEntry && (
        <EntryFlow
          receipt={entryReceipt}
          onMoveMoney={(carried) => {
            setShowEntry(false)
            setEntryReceipt(null)
            setShowMove(carried || {})
          }}
          onClose={() => {
            setShowEntry(false)
            setEntryReceipt(null)
          }}
          onSaved={() => {
            setShowEntry(false)
            setEntryReceipt(null)
          }}
        />
      )}
    </div>
  )
}
