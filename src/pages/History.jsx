import { useEffect, useMemo, useState, memo, useCallback, useRef } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { format } from 'date-fns'
import { Search, Pencil, Trash2, Banknote, ChevronRight, SlidersHorizontal } from 'lucide-react'
import { useCollection } from '../hooks/useCollection'
import { useSettings } from '../hooks/useSettings'
import { useAuth } from '../context/AuthContext'
import { queueOps } from '../lib/firestore'
import { buildActivityFeed } from '../lib/activity'
import { useUndoableDelete } from '../hooks/useUndoableDelete'
import { CATEGORIES, CATEGORY_ICONS, COUNTRIES } from '../lib/constants'
import { formatJPY, formatINR, formatByCountry, toDate, toDateInputValue, parseDateInput } from '../lib/format'
import {
  downloadCsv,
  expenseFromCsvRow,
  incomeFromCsvRow,
  formatDateForCsv,
  EXPENSE_CSV_COLUMNS,
  INCOME_CSV_COLUMNS,
} from '../lib/csv'
import { normalizeStore, rankStores, storeKey } from '../lib/stores'
import { hasRoute, routeLabel } from '../lib/route'
import EntryFlow from '../components/entry/EntryFlow'
import MoveMoneySheet from '../components/entry/MoveMoneySheet'
import IncomeForm from '../components/entry/IncomeForm'
import EmptyState from '../components/ui/EmptyState'
import Skeleton from '../components/ui/Skeleton'
import CsvImportButton from '../components/ui/CsvImportButton'
import FloatingActionButton from '../components/ui/FloatingActionButton'
import SwipeableRow from '../components/ui/SwipeableRow'
import { countryOf } from '../lib/money'
import { useToast } from '../context/ToastContext'
import BottomSheet from '../components/ui/BottomSheet'
import { capGroups, ROW_LIMIT } from '../lib/listWindow'
import { alreadyTagged, selectedRecords, selectionSummary, tagTripOps } from '../lib/tripTagging'
import { currencyChanges, deleteWithLinksOps, missingMethod, setMethodOps } from '../lib/bulkEdit'
import { vocabulary } from '../lib/storyIntake'
import { useMonthView } from '../hooks/useMonthView'
import { usePendingIds } from '../hooks/usePendingSync'
import { historyPlaces, placeName, unlinked, UNLINKED } from '../lib/accountView'
import AccountMonth from '../components/history/AccountMonth'

const EMPTY = ''

export default function History() {
  const { today, range: monthWindow, monthKey, selectMonth, resetMonth } = useMonthView()
  const [tab, setTab] = useState('all')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const location = useLocation()
  const [category, setCategory] = useState(EMPTY)
  const [country, setCountry] = useState(EMPTY)
  const [paymentMethod, setPaymentMethod] = useState(EMPTY)
  const [store, setStore] = useState(EMPTY)
  const [search, setSearch] = useState('')
  const [showFilters, setShowFilters] = useState(false)
  // One account at a time ('' = everything): see AccountMonth.
  const [placeKey, setPlaceKey] = useState('')
  // Needed so an imported row's currency can be derived from the account
  // its payment method names.
  const { settings } = useSettings()
  // Held steady across renders: `settings?.accounts || []` is a fresh array
  // every time, which would rebuild the vocabulary below on every keystroke.
  const accounts = useMemo(() => settings?.accounts || [], [settings?.accounts])
  const uid = useAuth()?.user?.uid
  const [editing, setEditing] = useState(null)
  // Which editor to open. Used to be inferred from the active tab, so the
  // All tab — where `tab` is neither 'expenses' nor 'income' — rendered no
  // editor at all and the pencil was a dead tap.
  const [editKind, setEditKind] = useState(null)
  const openEditor = useCallback((record, kind) => {
    setEditing(record)
    setEditKind(kind)
  }, [])
  const closeEditor = useCallback(() => {
    setEditing(null)
    setEditKind(null)
  }, [])
  const [addingIncome, setAddingIncome] = useState(false)
  const [addingExpense, setAddingExpense] = useState(false)
  // null = closed; an object = open, carrying whatever the entry flow
  // already knew (the amount typed on the keypad, the date chosen).
  const [showMove, setShowMove] = useState(null)
  // Date to stamp new entries with — for logging things after the fact (a trip
  // last week, a bill you forgot). Defaults to today.
  const [pickedLogDate, setLogDate] = useState(null)
  const logDate = pickedLogDate || toDateInputValue(today)

  // Picking rows to put on a trip. The trips themselves are only fetched once
  // picking starts — browsing history should not cost a read for a list nobody
  // has asked to see.
  const [selecting, setSelecting] = useState(false)
  const [picked, setPicked] = useState(() => new Set())
  const [choosingTrip, setChoosingTrip] = useState(false)
  const [choosingMethod, setChoosingMethod] = useState(false)
  const stopSelecting = useCallback(() => {
    setSelecting(false)
    setPicked(new Set())
    setChoosingTrip(false)
    setChoosingMethod(false)
  }, [])
  // A selection belongs to the list it was made on: another tab shows other
  // rows (the All feed's ids are not expense ids at all).
  const switchTab = (next) => {
    setTab(next)
    stopSelecting()
  }

  // A record opened from search: shown in its month, scrolled to, and lit up
  // for a moment so the eye lands on it.
  const [focusId, setFocusId] = useState(null)
  const scrolledTo = useRef(null)
  const focusTimer = useRef(null)
  useEffect(() => {
    const requested = location.state?.historyMonth
    if (!requested) return
    selectMonth(requested)
    if (['expenses', 'income', 'all'].includes(location.state.historyTab)) {
      setTab(location.state.historyTab)
    }
    setStart('')
    setEnd('')
    stopSelecting()
    const focus = location.state.historyFocus
    if (focus) {
      // Nothing left on may hide the very record that was asked for.
      setCategory(EMPTY)
      setCountry(EMPTY)
      setPaymentMethod(EMPTY)
      setStore(EMPTY)
      setSearch('')
      setPlaceKey('')
      scrolledTo.current = null
      setFocusId(focus)
    }
  }, [location.key, location.state, selectMonth, stopSelecting])
  useEffect(() => () => clearTimeout(focusTimer.current), [])
  // Opened for one account (Import's "See in History"): show just that one.
  useEffect(() => {
    const wanted = location.state?.historyPlace
    if (wanted) setPlaceKey(wanted)
  }, [location.key, location.state])

  const dateRange = useMemo(() => {
    if (!start && !end) return monthWindow
    return {
      start: start ? new Date(`${start}T00:00:00`) : undefined,
      end: end ? new Date(`${end}T23:59:59.999`) : undefined,
    }
  }, [start, end, monthWindow])

  const expenses = useCollection('expenses', { dateRange })
  const income = useCollection('income', { dateRange })

  // The places to pick from, the span they are shown for, and how many of this
  // span's records name no account at all.
  const places = useMemo(() => historyPlaces(accounts, expenses.data), [accounts, expenses.data])
  const placeRange = useMemo(
    () => ({
      from: dateRange?.start || new Date(0),
      to: dateRange?.end ? new Date(dateRange.end.getTime() + 1) : new Date(8.64e15),
    }),
    [dateRange]
  )
  const placeLabel = start || end ? 'the dates chosen' : monthWindow?.label || 'all dates'
  const looseCount = useMemo(
    () => unlinked({ expenses: expenses.data, income: income.data }, accounts, placeRange).length,
    [expenses.data, income.data, accounts, placeRange]
  )
  const place = placeKey === UNLINKED ? UNLINKED : places.find((p) => p.key === placeKey) || null
  // The "All activity" tab pulls from every collection. They only subscribe
  // while that tab is open, so the other two tabs cost nothing extra.
  const allEnabled = tab === 'all'
  const trips = useCollection('trips', { enabled: selecting })
  const { toast } = useToast()
  const transfers = useCollection('transfers', { dateRange, enabled: allEnabled })
  const recharges = useCollection('pasmoRecharges', { dateRange, enabled: allEnabled })
  const withdrawals = useCollection('withdrawals', { dateRange, enabled: allEnabled })
  const officeItems = useCollection('officeReimbursements', { dateRange, enabled: allEnabled })
  const passes = useCollection('commutePasses', { dateRange, enabled: allEnabled })
  const friendPurchases = useCollection('friendPurchases', { dateRange, enabled: allEnabled })
  const orders = useCollection('onlineOrders', { dateRange, enabled: allEnabled })
  const windfalls = useCollection('windfalls', { dateRange, enabled: allEnabled })
  const cashCounts = useCollection('cashCounts', { dateRange, enabled: allEnabled })
  const accountEntries = useCollection('accountEntries', { dateRange, enabled: allEnabled })

  // ---- Deleting ------------------------------------------------------------
  // Records waiting out their Undo, kept whole: by the time the delete runs the
  // month may have changed, and the list on screen no longer holds them.
  const doomed = useRef(new Map())
  // What can point back at a deleted record, from any date. Only listened to
  // once something is deleted on this visit.
  const [linksWanted, setLinksWanted] = useState(false)
  const linkOrders = useCollection('onlineOrders', { enabled: linksWanted })
  const linkClaims = useCollection('commuteClaims', { enabled: linksWanted })
  const linkWindfalls = useCollection('windfalls', { enabled: linksWanted })
  const linkOffice = useCollection('officeReimbursements', { enabled: linksWanted })
  const linkPasses = useCollection('commutePasses', { enabled: linksWanted })
  const loaded = (c) => (linksWanted && !c.loading && !c.error ? c.data : null)

  // The record and everything pointing at it — a group entry, a commute trip,
  // an order, a claim, a windfall — leave in ONE outbox commit, so a dropped
  // signal can never delete one half. Never waits on the server.
  const removeWithLinks = (id, kind) => {
    const record = doomed.current.get(id) || { id }
    doomed.current.delete(id)
    const { ops, loose } = deleteWithLinksOps(kind, record, {
      orders: loaded(linkOrders),
      claims: loaded(linkClaims),
      windfalls: loaded(linkWindfalls),
      officeItems: loaded(linkOffice),
      passes: loaded(linkPasses),
    })
    const { done } = queueOps(uid, ops, { label: `Delete ${kind}` })
    // A link that could not be checked yet goes on its own, so one already
    // gone cannot hold the delete back.
    for (const op of loose) queueOps(uid, [op], { label: 'Unlink deleted record' })
    return done.then((r) => {
      if (!r.ok) throw r.error || new Error('Refused')
    })
  }
  const expensesUndo = useUndoableDelete((id) => removeWithLinks(id, 'expense'), 'Expense')
  const incomeUndo = useUndoableDelete((id) => removeWithLinks(id, 'income'), 'Income')
  // Read through a ref so the callback handed to every row keeps ONE identity
  // for the life of the page. A new function each render would defeat the row's
  // memoisation completely, which is the whole point of extracting it.
  const undoRef = useRef(null)
  undoRef.current = { expense: expensesUndo, income: incomeUndo }
  const requestDelete = useCallback((record, kind) => {
    doomed.current.set(record.id, record)
    setLinksWanted(true)
    undoRef.current[kind].requestDelete(record.id)
  }, [])

  // For FILTERING: only what actually appears in the loaded records, so the
  // dropdown never offers a method that would return nothing.
  const paymentMethods = useMemo(() => {
    const set = new Set(expenses.data.map((e) => e.paymentMethod).filter(Boolean))
    return Array.from(set)
  }, [expenses.data])

  // For ASSIGNING: everything that can pay for something — your accounts and
  // the fixed methods — from the one vocabulary the entry sheet and
  // conversational entry also read. Filtering and assigning are opposite questions, and
  // using the filter list to assign would mean you could only ever set a card
  // that some record already carried.
  const assignableMethods = useMemo(
    () => vocabulary({ accounts, trips: [] }).paymentMethods,
    [accounts]
  )

  // Shops seen in the loaded range, most-spent first, so the picker leads with
  // the places you actually go instead of an alphabet soup of one-offs.
  const storeOptions = useMemo(() => {
    const names = rankStores(expenses.data, { limit: Infinity }).map((s) => s.name)
    // Keep the active filter listed even when a narrowed date range no longer
    // contains it — otherwise the select goes blank while still filtering.
    return names.some((n) => storeKey(n) === storeKey(store)) || !store
      ? names
      : [store, ...names]
  }, [expenses.data, store])

  const togglePick = useCallback((id) => {
    setPicked((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  // A folded panel must still say what it is doing, or a filter left on looks
  // like missing data — the same reason the 300-row cap is announced.
  const filtersOn = Boolean(start || end || category || country || paymentMethod || store)
  const filterSummary = useMemo(() => {
    const on = [
      start && `from ${start}`,
      end && `to ${end}`,
      category,
      country,
      paymentMethod,
      store && `🏪 ${store}`,
    ].filter(Boolean)
    return on.length > 0 ? `Filtering: ${on.join(' · ')}` : 'Date range, category, card, store, CSV'
  }, [start, end, category, country, paymentMethod, store])

  const searchLower = search.trim().toLowerCase()

  // Memoised on what they actually read, so a toast or an unrelated snapshot
  // does not re-filter (and re-group) the whole month.
  const expensesPending = expensesUndo.pendingIds
  const filteredExpenses = useMemo(
    () =>
      expenses.data.filter((e) => {
        if (expensesPending.has(e.id)) return false
        if (category && e.category !== category) return false
        // The currency it is counted in, not a stored field the card overrides.
        if (country && countryOf(e) !== country) return false
        if (paymentMethod && e.paymentMethod !== paymentMethod) return false
        if (store && storeKey(e.store) !== storeKey(store)) return false
        if (
          searchLower &&
          !e.note?.toLowerCase().includes(searchLower) &&
          !e.store?.toLowerCase().includes(searchLower)
        )
          return false
        return true
      }),
    [expenses.data, expensesPending, category, country, paymentMethod, store, searchLower]
  )

  const incomePending = incomeUndo.pendingIds
  const filteredIncome = useMemo(
    () =>
      income.data.filter((r) => {
        if (incomePending.has(r.id)) return false
        if (searchLower && !r.note?.toLowerCase().includes(searchLower) && !r.source?.toLowerCase().includes(searchLower))
          return false
        return true
      }),
    [income.data, incomePending, searchLower]
  )

  const records = tab === 'expenses' ? filteredExpenses : filteredIncome
  // Firebase's own "not uploaded yet" flag, per record, for the open tab.
  const pendingIds = usePendingIds(tab === 'expenses' ? 'expenses' : 'income')

  // ---- All-activity feed: every collection merged, newest first ----
  const activityFeed = useMemo(() => {
    if (tab !== 'all') return []
    return buildActivityFeed({
      expenses: expenses.data,
      income: income.data,
      transfers: transfers.data,
      recharges: recharges.data,
      withdrawals: withdrawals.data,
      officeItems: officeItems.data,
      passes: passes.data,
      friendPurchases: friendPurchases.data,
      orders: orders.data,
      windfalls: windfalls.data,
      cashCounts: cashCounts.data,
      accountEntries: accountEntries.data,
      accounts,
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    tab,
    accounts,
    expenses.data,
    income.data,
    transfers.data,
    recharges.data,
    withdrawals.data,
    officeItems.data,
    passes.data,
    friendPurchases.data,
    orders.data,
    windfalls.data,
    cashCounts.data,
    accountEntries.data,
  ])

  const activityFiltered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return activityFeed
    return activityFeed.filter((r) => `${r.title} ${r.detail} ${r.kind}`.toLowerCase().includes(q))
  }, [activityFeed, search])

  const allLoading =
    tab === 'all' &&
    (expenses.loading ||
      income.loading ||
      transfers.loading ||
      recharges.loading ||
      withdrawals.loading ||
      officeItems.loading ||
      passes.loading ||
      friendPurchases.loading ||
      orders.loading ||
      windfalls.loading ||
      cashCounts.loading ||
      accountEntries.loading)

  const loading = tab === 'all' ? allLoading : tab === 'expenses' ? expenses.loading : income.loading

  // Group records (already sorted date-desc) by local day, with per-day totals.
  // Yen and rupees are different currencies — income as much as spending — so
  // day totals keep them apart.
  //
  // This walks every record, formats a date key per record and a label per day.
  // As a bare expression it re-ran on every keystroke in the search box, every
  // toast, and every snapshot from any of the twelve collections this page
  // subscribes to — regrouping the whole history to redraw one character.
  const dayGroups = useMemo(() => {
    const source = tab === 'all' ? activityFiltered : records
    const map = new Map()
    for (const record of source) {
      const key = toDateInputValue(record.date)
      if (!map.has(key)) map.set(key, [])
      map.get(key).push(record)
    }
    return [...map.entries()].map(([key, recs]) => {
      const label = format(parseDateInput(key), 'EEE, d MMM yyyy')
      if (tab === 'all') return { key, records: recs, label, totalLabel: '' }
      let jpy = 0
      let inr = 0
      for (const r of recs) {
        if (countryOf(r) === 'IN') inr += r.amount || 0
        else jpy += r.amount || 0
      }
      const totalLabel = [jpy > 0 ? formatJPY(jpy) : null, inr > 0 ? formatINR(inr) : null]
        .filter(Boolean)
        .join(' · ')
      return { key, records: recs, label, totalLabel }
    })
  }, [tab, activityFiltered, records])

  // Bounded DOM on a long history. Below the threshold this is the same array
  // the grouping produced, so a normal month renders exactly as before.
  const { groups: visibleGroups, hidden: hiddenRows } = useMemo(
    () => capGroups(dayGroups),
    [dayGroups]
  )

  // The expense rows actually DRAWN. Picking counts and writes these and
  // nothing else: a pick since hidden by a filter, a search or the row cap is
  // not on screen, and nothing in this app should change a figure you cannot
  // see. The same goes for the rows reading "Food · — · JP".
  const shownExpenses = useMemo(
    () => (tab === 'expenses' ? visibleGroups.flatMap((g) => g.records) : []),
    [tab, visibleGroups]
  )
  const dashRows = useMemo(() => missingMethod(shownExpenses), [shownExpenses])
  const pickedRecords = useMemo(() => selectedRecords(shownExpenses, picked), [shownExpenses, picked])
  const pickedSummary = useMemo(() => selectionSummary(pickedRecords), [pickedRecords])
  const moving = useMemo(() => alreadyTagged(pickedRecords), [pickedRecords])

  // Scroll a record opened from search into view once its row is drawn.
  useEffect(() => {
    if (!focusId || scrolledTo.current === focusId) return
    const el = document.getElementById(`rec-${focusId}`)
    if (!el) return // still loading: tried again when the rows arrive
    scrolledTo.current = focusId
    el.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
    clearTimeout(focusTimer.current)
    focusTimer.current = setTimeout(() => setFocusId(null), 2500)
  }, [focusId, visibleGroups])

  // Never waits on the server: the outbox has it on the phone at once. A
  // refusal later is said out loud; the item waits in the outbox to retry.
  const queue = (ops, label) => {
    const { done } = queueOps(uid, ops, { label })
    done.then((r) => {
      if (!r.ok) toast('⚠️ The server refused that change — it is waiting in the outbox')
    })
  }

  // ONE commit for the whole selection. Half a trip tagged is a total that is
  // wrong in a way nobody can see.
  const addToTrip = (trip) => {
    const ops = tagTripOps(pickedRecords.map((r) => r.id), trip?.id ?? null)
    if (ops.length === 0) return
    try {
      queue(ops, trip ? `🧳 ${trip.name}` : 'Off their trip')
    } catch {
      toast('⚠️ Could not save that — try again')
      return
    }
    toast(trip ? `✓ ${ops.length} added to 🧳 ${trip.name}` : `✓ ${ops.length} taken off their trip`)
    stopSelecting()
  }

  // Answering the dash in "Food · — · JP". The method decides the currency, so
  // both are written together, and what that would move is shown first.
  const setMethod = (method) => {
    const ops = setMethodOps(pickedRecords, method, accounts)
    if (ops.length === 0) return
    try {
      queue(ops, `Card → ${method}`)
    } catch {
      toast('⚠️ Could not save that — try again')
      return
    }
    toast(`✓ ${ops.length} set to ${method}`)
    stopSelecting()
  }

  const handleExport = () => {
    if (tab === 'all') {
      downloadCsv(
        'all-activity.csv',
        activityFiltered,
        [
          { label: 'Date', value: (r) => formatDateForCsv(r) },
          { label: 'Type', value: (r) => r.kind },
          { label: 'What', value: (r) => r.title },
          { label: 'Detail', value: (r) => r.detail },
          { label: 'Direction', value: (r) => (r.tone === 'in' ? 'in' : r.tone === 'out' ? 'out' : 'move') },
          { label: 'Amount', value: (r) => r.amount },
          { label: 'Currency', value: (r) => (r.country === 'IN' ? 'INR' : 'JPY') },
        ]
      )
      return
    }
    // The same columns the importer below reads back, so a round trip keeps
    // each record's account and currency.
    if (tab === 'expenses') downloadCsv('expenses.csv', filteredExpenses, EXPENSE_CSV_COLUMNS)
    else downloadCsv('income.csv', filteredIncome, INCOME_CSV_COLUMNS)
  }

  const resetView = () => {
    resetMonth()
    setStart('')
    setEnd('')
    setCategory(EMPTY)
    setCountry(EMPTY)
    setPaymentMethod(EMPTY)
    setStore(EMPTY)
    setSearch('')
    setLogDate(null)
    stopSelecting()
  }

  return (
    <div className="space-y-3 pb-16 lg:mx-auto lg:max-w-3xl lg:pb-0">
      {/* Every control above the records, in one card: which month, logging for
          a given day, and the month-end audit. They were four stacked cards and
          a line of help text, which put the first record below the fold. */}
      <section className="card space-y-2 p-2.5" aria-label="Monthly history">
        <div className="flex items-center gap-2">
          <input
            type="month"
            aria-label="History month"
            value={start || end ? '' : monthKey}
            onChange={(e) => {
              if (!e.target.value) return
              selectMonth(e.target.value)
              setStart('')
              setEnd('')
              stopSelecting()
            }}
            className="input min-w-0 flex-1"
          />
          <button
            type="button"
            aria-label="Reset month view"
            className="btn-primary min-h-11 shrink-0 px-3 text-xs"
            onClick={resetView}
          >
            Reset
          </button>
          <button
            type="button"
            aria-label="All dates"
            className="btn-ghost min-h-11 shrink-0 px-3 text-xs"
            onClick={() => {
              selectMonth('all')
              setStart('')
              setEnd('')
              stopSelecting()
            }}
          >
            All
          </button>
          {/* Always one tap away — no need to wait for the salary-day prompt. */}
          <Link
            to="/audit"
            aria-label="Month-end audit"
            title="Month-end audit"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-lg transition-transform active:scale-95 touch-manipulation"
          >
            <span aria-hidden="true">🧮</span>
          </Link>
        </div>
        {/* Log for any day — pick a date, then add. The entry saves on that date
            and shows up in its day group, wherever you happen to log it from. */}
        <div className="flex items-center gap-2">
          <input
            type="date"
            aria-label="Log for a specific day"
            value={logDate}
            onChange={(e) => {
              setLogDate(e.target.value)
              if (e.target.value) {
                selectMonth(e.target.value.slice(0, 7))
                setStart('')
                setEnd('')
                stopSelecting()
              }
            }}
            className="input min-w-0 flex-1"
          />
          <button
            type="button"
            onClick={() => setAddingExpense(true)}
            className="btn-primary min-h-11 shrink-0 px-3 text-xs"
          >
            ＋ Expense
          </button>
          <button
            type="button"
            onClick={() => setAddingIncome(true)}
            className="min-h-11 shrink-0 rounded-xl border border-gray-300/60 bg-gray-100 px-3 text-xs font-semibold text-gray-700 active:scale-95 dark:border-transparent dark:bg-neutral-800 dark:text-gray-200"
          >
            ＋ Income
          </button>
        </div>
      </section>

      <PlaceChips
        places={places}
        value={place ? placeKey : ''}
        looseCount={looseCount}
        onChange={(key) => {
          setPlaceKey(key)
          stopSelecting()
        }}
      />
      {place && (
        <AccountMonth place={place} accounts={accounts} range={placeRange} label={placeLabel} onEdit={openEditor} />
      )}

      {!place && (<>
      {/* One row: which ledger, and — for spending — the way into grouping it
          onto a trip. */}
      <div className="flex items-center gap-2">
        <div className="flex min-w-0 flex-1 rounded-full border border-gray-300/80 bg-white p-1 shadow-sm dark:border-white/5 dark:bg-neutral-900 dark:shadow-none">
          <TabButton active={tab === 'all'} onClick={() => switchTab('all')}>
            All
          </TabButton>
          <TabButton active={tab === 'expenses'} onClick={() => switchTab('expenses')}>
            Expenses
          </TabButton>
          <TabButton active={tab === 'income'} onClick={() => switchTab('income')}>
            Income
          </TabButton>
        </div>
        {tab === 'expenses' && (
          <button
            type="button"
            onClick={() => (selecting ? stopSelecting() : setSelecting(true))}
            aria-label={selecting ? 'Cancel' : 'Select to group'}
            className="min-h-10 shrink-0 rounded-full border border-gray-300/60 bg-gray-100 px-3 text-xs font-semibold text-gray-700 active:scale-95 dark:border-transparent dark:bg-neutral-800 dark:text-gray-200"
          >
            {/* The label spells itself out where there is room; on a phone the
                case alone says it, and the aria-label carries the meaning. */}
            <span aria-hidden="true">🧳</span>
            <span className="ml-1 hidden sm:inline">{selecting ? 'Cancel' : 'Select to group'}</span>
          </button>
        )}
      </div>

      {/* Search, with the filters folded behind one button beside it. */}
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 dark:text-gray-500">
            <Search size={15} aria-hidden="true" />
          </span>
          <input
            type="text"
            aria-label="Search history"
            placeholder={
              tab === 'all'
                ? 'Search all activity…'
                : tab === 'expenses'
                  ? 'Search notes or stores…'
                  : 'Search notes…'
            }
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="input pl-9"
          />
        </div>
        <button
          type="button"
          onClick={() => setShowFilters((v) => !v)}
          aria-expanded={showFilters}
          aria-controls={showFilters ? 'history-filters' : undefined}
          aria-label="Filter, export, import"
          aria-describedby="history-filter-summary"
          className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-gray-300/60 bg-gray-100 text-gray-700 active:scale-95 touch-manipulation dark:border-transparent dark:bg-neutral-800 dark:text-gray-200"
        >
          <SlidersHorizontal size={16} aria-hidden="true" />
          {filtersOn && (
            <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-indigo-500" aria-hidden="true" />
          )}
        </button>
      </div>
      {/* A filter left on is said out loud while the panel is folded, or it
          looks like missing data. Otherwise it is the button's description. */}
      <p
        id="history-filter-summary"
        className={
          filtersOn && !showFilters
            ? 'px-1 text-[11px] font-medium text-gray-500 dark:text-gray-400'
            : 'sr-only'
        }
      >
        {filterSummary}
      </p>

      {showFilters && (
        <div id="history-filters" className="card space-y-2 p-3">
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs text-gray-500 space-y-1 block dark:text-gray-400">
              From
              <input type="date" value={start} onChange={(e) => setStart(e.target.value)} className="input" />
            </label>
            <label className="text-xs text-gray-500 space-y-1 block dark:text-gray-400">
              To
              <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} className="input" />
            </label>
          </div>

          {tab === 'expenses' && (
            // 2 columns on phones (3 side-by-side selects clip their labels);
            // 4 across on a desktop, where the row was mostly empty space.
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              <select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)} className="input">
                <option value="">All categories</option>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select aria-label="Country" value={country} onChange={(e) => setCountry(e.target.value)} className="input">
                <option value="">All countries</option>
                {COUNTRIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                aria-label="Payment method"
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                className="input"
              >
                <option value="">All methods</option>
                {paymentMethods.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              {storeOptions.length > 0 && (
                <select
                  aria-label="Store"
                  value={store}
                  onChange={(e) => setStore(e.target.value)}
                  className="input col-span-2 lg:col-span-1"
                >
                  <option value="">All stores</option>
                  {storeOptions.map((s) => (
                    <option key={s} value={s}>
                      🏪 {s}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          <div className="grid gap-2 sm:grid-cols-2">
            <button type="button" onClick={handleExport} className="btn-ghost w-full py-2 text-xs">
              ⬇ Export CSV
            </button>
            {tab !== 'all' && (
              <CsvImportButton
                // Written as outbox commits: on the phone at once, uploaded in
                // whole chunks. The payment method (or account) decides the
                // currency, exactly as every entry form does; the Country column
                // only speaks for cash or a method the app no longer knows.
                collection={tab === 'expenses' ? 'expenses' : 'income'}
                mapRow={
                  tab === 'expenses'
                    ? (row) => expenseFromCsvRow(row, accounts, { normalizeStore })
                    : (row) => incomeFromCsvRow(row, accounts)
                }
              />
            )}
          </div>
        </div>
      )}

      <div className="space-y-2">
        {loading && (
          <>
            <Skeleton className="h-[68px] w-full" />
            <Skeleton className="h-[68px] w-full" />
            <Skeleton className="h-[68px] w-full" />
          </>
        )}
        {!loading && tab === 'all' && activityFiltered.length === 0 && (
          <EmptyState icon="🗂️" message="No activity in this range" />
        )}
        {!loading && tab !== 'all' && records.length === 0 && (
          <EmptyState
            icon="🗂️"
            message="No records match"
            actionLabel={tab === 'expenses' ? '+ Add expense' : '+ Add income'}
            onAction={() => (tab === 'expenses' ? setAddingExpense(true) : setAddingIncome(true))}
          />
        )}

        {/* All-activity tab: one timeline over every collection. Expenses and
            income open their editor in place — they used to link to '/history',
            the page already on screen, so the tap did nothing. The rest still
            tap through to the screen that owns them. */}
        {tab === 'all' &&
          visibleGroups.map((group) => (
            <div key={group.key} className="space-y-2">
              <p className="px-1 pt-2 text-xs font-semibold text-gray-400">
                {group.label}
              </p>
              {group.records.map((r) => {
                // Expenses and income are edited right here; everything else
                // still taps through to the screen that owns it.
                const Row = r.edit ? 'button' : Link
                const rowProps = r.edit
                  ? { type: 'button', onClick: () => openEditor(r.record, r.edit) }
                  : { to: r.to }
                return (
                <Row
                  key={r.id}
                  {...rowProps}
                  // The feed's tone for the row (in / out / move) draws a
                  // stripe down its left edge — see index.css.
                  data-tone={r.tone}
                  className="card flex w-full items-center gap-3 p-3 pl-4 text-left transition-transform active:scale-[0.99] touch-manipulation"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gray-100 text-base dark:bg-neutral-800">
                    {r.icon}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-gray-900 dark:text-gray-100">
                      {r.title}
                    </p>
                    <p className="truncate text-xs text-gray-500 dark:text-gray-400">
                      {r.kind}
                      {r.detail && ` · ${r.detail}`}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 text-sm font-semibold tabular-nums ${
                      r.tone === 'in'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : r.tone === 'out'
                          ? 'text-gray-900 dark:text-gray-100'
                          : 'text-gray-400 dark:text-gray-500'
                    }`}
                  >
                    {r.tone === 'in' ? '+' : r.tone === 'out' ? '−' : ''}
                    {formatByCountry(r.amount, r.country)}
                  </span>
                  {r.edit ? (
                    <Pencil size={14} className="shrink-0 text-gray-400" aria-hidden="true" />
                  ) : (
                    <ChevronRight size={15} className="shrink-0 text-gray-400" aria-hidden="true" />
                  )}
                </Row>
                )
              })}
            </div>
          ))}

        {tab !== 'all' &&
          visibleGroups.map((group) => (
          <div key={group.key} className="space-y-2">
            <div className="flex items-baseline justify-between gap-3 px-1 pt-2">
              <p className="min-w-0 flex-1 text-xs font-semibold text-gray-400">
                {group.label}
              </p>
              {group.totalLabel && (
                <p className="shrink-0 text-xs font-medium tabular-nums text-gray-400">
                  {group.totalLabel}
                </p>
              )}
            </div>
            {group.records.map((record) => (
              <LedgerRow
                key={record.id}
                record={record}
                tab={tab}
                onEdit={openEditor}
                onDelete={requestDelete}
                selecting={selecting}
                picked={picked.has(record.id)}
                onPick={togglePick}
                pending={pendingIds.has(record.id)}
                focused={focusId === record.id}
              />
            ))}
          </div>
        ))}
      </div>

      {/* Said out loud rather than truncating in silence. A list that quietly
          stops at 300 looks like missing data; narrowing the range or exporting
          is the honest way to reach the rest. */}
      {hiddenRows > 0 && (
        <p className="px-1 pt-2 text-center text-[11px] text-gray-400 dark:text-gray-500">
          Showing the most recent {ROW_LIMIT.toLocaleString()} — {hiddenRows.toLocaleString()} older
          {hiddenRows === 1 ? ' record is' : ' records are'} not drawn. Narrow the date range, or
          export to CSV for the lot.
        </p>
      )}
      </>)}

      {/* What is picked, and what it comes to. Sits above the tab bar rather
          than in a sheet: the numbers have to stay visible while more rows are
          being tapped. */}
      {selecting && (
        <div className="fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+4.5rem)] z-30 px-4">
          <div className="mx-auto flex max-w-md items-center gap-3 rounded-2xl border border-indigo-500/30 bg-white/95 p-3 shadow-lg backdrop-blur dark:bg-neutral-900/95">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                {pickedSummary.count === 0
                  ? 'Tap the rows to group'
                  : `${pickedSummary.count} selected`}
              </p>
              {pickedSummary.count === 0 && dashRows.length > 0 && (
                <button
                  type="button"
                  onClick={() => setPicked(new Set(dashRows.map((r) => r.id)))}
                  className="text-xs font-semibold text-indigo-600 dark:text-indigo-400"
                >
                  Pick the {dashRows.length} with no card
                </button>
              )}
              {pickedSummary.count > 0 && (
                <p className="text-xs tabular-nums text-gray-500 dark:text-gray-400">
                  {[
                    pickedSummary.totals.JP > 0 && formatJPY(pickedSummary.totals.JP),
                    pickedSummary.totals.IN > 0 && formatINR(pickedSummary.totals.IN),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              )}
            </div>
            <button
              type="button"
              disabled={pickedSummary.count === 0}
              onClick={() => setChoosingMethod(true)}
              className="shrink-0 rounded-xl border border-gray-300/60 bg-gray-100 px-3 py-2 text-xs font-semibold text-gray-700 disabled:opacity-40 dark:border-transparent dark:bg-neutral-800 dark:text-gray-200"
            >
              Set card
            </button>
            <button
              type="button"
              disabled={pickedSummary.count === 0}
              onClick={() => setChoosingTrip(true)}
              className="btn-primary shrink-0 px-4 py-2 text-xs disabled:opacity-40"
            >
              Add to trip →
            </button>
          </div>
        </div>
      )}

      {choosingMethod && (
        <BottomSheet onClose={() => setChoosingMethod(false)} title="Which card or account?">
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Setting this on {pickedSummary.count} record{pickedSummary.count === 1 ? '' : 's'}. The
            card decides the currency, so both are written together.
          </p>

          <div className="space-y-2">
            {assignableMethods.map((method) => {
              const moving = currencyChanges(pickedRecords, method, accounts)
              return (
                <button
                  key={method}
                  type="button"
                  onClick={() => setMethod(method)}
                  className="card flex w-full items-center justify-between gap-3 p-3 text-left active:scale-[0.99] touch-manipulation"
                >
                  <span className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                    {method}
                  </span>
                  {/* Said before it happens: this moves figures between two
                      totals that must never be added together. */}
                  {moving.count > 0 && (
                    <span className="shrink-0 text-[11px] font-medium text-amber-600 dark:text-amber-400">
                      {moving.count} would become {moving.to === 'IN' ? '₹ rupees' : '¥ yen'}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </BottomSheet>
      )}

      {choosingTrip && (
        <BottomSheet onClose={() => setChoosingTrip(false)} title="Which trip?">
          {/* Said before it happens: re-tagging takes spending off another trip
              and out of ITS total, which is a number changing somewhere the
              person is not looking. */}
          {moving.count > 0 && (
            <p className="rounded-xl bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-400">
              {moving.count} of these {moving.count === 1 ? 'is' : 'are'} already on another trip.
              Adding {moving.count === 1 ? 'it' : 'them'} here takes {moving.count === 1 ? 'it' : 'them'}
              {' '}off that one, and its total drops.
            </p>
          )}

          {trips.loading && <Skeleton className="h-16 w-full" />}

          {!trips.loading && trips.data.length === 0 && (
            <p className="text-sm text-gray-500 dark:text-gray-400">
              No trips yet — make one on the Trips tab, then come back and group these onto it.
            </p>
          )}

          <div className="space-y-2">
            {trips.data.map((trip) => (
              <button
                key={trip.id}
                type="button"
                onClick={() => addToTrip(trip)}
                className="card flex w-full items-center justify-between gap-3 p-3 text-left active:scale-[0.99] touch-manipulation"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-gray-900 dark:text-gray-100">
                    🧳 {trip.name}
                  </span>
                  <span className="block text-xs text-gray-500 dark:text-gray-400">
                    {toDate(trip.startDate)?.toLocaleDateString()}
                    {trip.endDate && ` → ${toDate(trip.endDate).toLocaleDateString()}`}
                  </span>
                </span>
                <span className="shrink-0 text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                  Add
                </span>
              </button>
            ))}
          </div>

          {/* The way back out. Tagging is reversible in one tap, which is what
              makes it safe to try. */}
          <button
            type="button"
            onClick={() => addToTrip(null)}
            className="w-full rounded-xl border border-gray-300/60 py-2.5 text-xs font-semibold text-gray-600 active:scale-[0.99] dark:border-white/10 dark:text-gray-300"
          >
            Take these off their trip
          </button>
        </BottomSheet>
      )}

      {/* The all-activity tab gets the button too: the entry sheet covers
          everything that shows up there — expenses, a split of one lump sum,
          a cash withdrawal, a card top-up, or a plain credit/debit. */}
      <FloatingActionButton
        label={tab === 'income' ? 'Add income' : 'Add entry'}
        onClick={() => (tab === 'income' ? setAddingIncome(true) : setAddingExpense(true))}
      />

      {editing && editKind === 'expense' && <EntryFlow initial={editing} onClose={closeEditor} />}
      {editing && editKind === 'income' && <IncomeForm initial={editing} onClose={closeEditor} />}
      {addingIncome && (
        <IncomeForm initialDate={parseDateInput(logDate)} onClose={() => setAddingIncome(false)} />
      )}
      {addingExpense && (
        <EntryFlow
          initialDate={parseDateInput(logDate)}
          onMoveMoney={(carried) => {
            setAddingExpense(false)
            setShowMove(carried || {})
          }}
          onClose={() => setAddingExpense(false)}
        />
      )}
      {showMove && <MoveMoneySheet initial={showMove} onClose={() => setShowMove(null)} />}
    </div>
  )
}

// One expense or income line.
//
// Memoised, which only became possible once the props stopped being rebuilt on
// every render: the callbacks are stable, and `record` changes identity only
// when that record actually changes. Without this, a page holding hundreds of
// rows redrew all of them whenever anything on the screen moved — a keystroke
// in the search box, or a toast fired by an unrelated save.
const LedgerRow = memo(function LedgerRow({ record, tab, onEdit, onDelete, selecting, picked, onPick, pending, focused }) {
  const isExpenses = tab === 'expenses'
  const kind = isExpenses ? 'expense' : 'income'

  // While picking, the whole row is the checkbox and swiping is off — a swipe
  // that deletes and a tap that selects are too close together to share a row.
  //
  // A real <label>, not a div with an onClick. The browser then gives the row
  // its own behaviour for free: click anywhere on it, reach it with Tab, toggle
  // it with Space, and a focus ring that says where you are. It was a readOnly
  // checkbox inside a clickable div, which is tappable and nothing else — and
  // on a laptop, nothing else is a dead end. With no handler on the container
  // there is also no double-toggle when the box itself is clicked.
  const Shell = selecting ? 'label' : 'div'
  const card = (
      <Shell
        id={`rec-${record.id}`}
        data-tone={isExpenses ? 'out' : 'in'}
        // Lit up for a moment when opened from search, so the eye lands on it.
        data-focused={focused || undefined}
        className={`card p-3 pl-4 flex items-center gap-3 animate-[toast-in_0.15s_ease-out] ${
          selecting ? 'cursor-pointer focus-within:ring-2 focus-within:ring-indigo-400' : ''
        } ${picked || focused ? 'ring-2 ring-indigo-500' : ''}`}
      >
        {selecting && (
          <input
            type="checkbox"
            checked={picked}
            onChange={() => onPick(record.id)}
            aria-label={`Select ${formatByCountry(record.amount, countryOf(record))} ${record.category || ''}`}
            className="h-5 w-5 shrink-0 accent-indigo-600"
          />
        )}
        {record.tripId && (
          <span className="shrink-0 text-xs" title="Already on a trip" aria-label="Already on a trip">
            🧳
          </span>
        )}
        {isExpenses ? (
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gray-100 text-base dark:bg-neutral-800">
            {CATEGORY_ICONS[record.category] || '📌'}
          </span>
        ) : (
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400">
            <Banknote size={16} aria-hidden="true" />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">
            {/* Rupee income is rupees too — it used to be printed as yen. */}
            {formatByCountry(record.amount, countryOf(record))}
          </p>
          <p className="text-xs text-gray-500 truncate dark:text-gray-400">
            {isExpenses
              ? `${record.category} · ${record.paymentMethod || '—'} · ${countryOf(record)}`
              : record.source}
            {/* A journey shows its route; everything else its shop. */}
            {hasRoute(record)
              ? ` · 🚌 ${routeLabel(record.fromPlace, record.toPlace)}`
              : record.store && ` · 🏪 ${record.store}`}
            {record.friend && ` · 🤝 for ${record.friend}`}
            {record.note && ` · ${record.note}`}
          </p>
          {pending && (
            <p className="text-[11px] font-medium text-sky-700 dark:text-sky-300">⏳ Waiting to sync</p>
          )}
          {record.needsCategory && (
            <p className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
              ⚡ From Shortcut · tap edit to set the category
              {record.paymentUnmatched ? ' · payment not recognised' : ''}
            </p>
          )}
        </div>
        <div className={`shrink-0 gap-0.5 ${selecting ? 'hidden' : 'flex'}`}>
          <button
            type="button"
            onClick={() => onEdit(record, kind)}
            aria-label="Edit"
            className="flex h-11 w-11 items-center justify-center rounded-full text-gray-400 transition-all hover:text-indigo-600 active:scale-90 touch-manipulation dark:text-gray-500 dark:hover:text-indigo-400"
          >
            <Pencil size={15} />
          </button>
          <button
            type="button"
            onClick={() => onDelete(record, kind)}
            aria-label="Delete"
            className="flex h-11 w-11 items-center justify-center rounded-full text-gray-400 transition-all hover:text-red-500 active:scale-90 touch-manipulation dark:text-gray-500 dark:hover:text-red-400"
          >
            <Trash2 size={15} />
          </button>
        </div>
      </Shell>
  )

  if (selecting) return card
  return (
    <SwipeableRow onEdit={() => onEdit(record, kind)} onDelete={() => onDelete(record, kind)}>
      {card}
    </SwipeableRow>
  )
})

// Which place's history: everything, one account, cash or a card, or the
// records that name no account. One row that scrolls sideways.
function PlaceChips({ places, value, looseCount, onChange }) {
  const chip = (key, text, extra) => (
    <button
      key={key || 'all'}
      type="button"
      aria-pressed={value === key}
      onClick={() => onChange(key)}
      className={`min-h-10 shrink-0 rounded-full px-3.5 text-xs font-semibold transition-transform active:scale-95 touch-manipulation ${
        value === key
          ? 'bg-indigo-600 text-white dark:bg-indigo-500'
          : 'border border-gray-300/60 bg-gray-100 text-gray-700 dark:border-transparent dark:bg-neutral-800 dark:text-gray-300'
      }`}
    >
      {text}
      {extra}
    </button>
  )
  return (
    <div role="group" aria-label="Show one account" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {chip('', 'All accounts')}
      {places.map((p) => chip(p.key, placeName(p)))}
      {chip(
        UNLINKED,
        'Not linked',
        looseCount > 0 && (
          <span className="ml-1.5 rounded-full bg-amber-500/20 px-1.5 text-amber-600 dark:text-amber-300">{looseCount}</span>
        )
      )}
    </div>
  )
}

function TabButton({ active, onClick, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex-1 rounded-full py-2 text-sm font-medium transition-all active:scale-95 touch-manipulation ${
        active
          ? 'bg-indigo-600 text-white dark:bg-indigo-500'
          : 'text-gray-600 dark:text-gray-400'
      }`}
    >
      {children}
    </button>
  )
}
