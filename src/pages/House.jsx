import { useEffect, useMemo, useRef, useState } from 'react'
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts'
import { CalendarClock, CloudSun, FileText, House as HouseIcon, Loader2, Pencil, Upload } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import { useCollection } from '../hooks/useCollection'
import { useSettings } from '../hooks/useSettings'
import { aiEnabled, failureText, hasApiKey, isOnline, setAiEnabled } from '../lib/ai'
import { addDays, extractBill, KIND_LABEL, MIN_CONFIDENCE, UTILITY_KINDS } from '../lib/billRead'
import { chartTheme, HOUSE_COLORS } from '../lib/chartTheme'
import { queueOps } from '../lib/firestore'
import { formatJPY, parseDateInput, toDateInputValue } from '../lib/format'
import {
  billDraftOf,
  billEditOps,
  billSaveOps,
  billsOf,
  dueSoon,
  findBillMatch,
  HOUSE_KINDS,
  houseItems,
  houseMonths,
  houseSummary,
  periodOf,
  shareOfPay,
} from '../lib/houseCosts'
import { compressImage } from '../lib/imageCompress'
import { paymentMethodsFor } from '../lib/money'
import { slipKind } from '../lib/payslipBook'
import { CITIES, cityByName, dailyTemps } from '../lib/weather'
import GeminiKey from '../components/ai/GeminiKey'
import BillKind from '../components/house/BillKind'
import { KIND_ICON } from '../components/house/kindIcons'
import BillReview from '../components/house/BillReview'
import EmptyState from '../components/ui/EmptyState'

// House: only what the home costs. Rent and the four bills, nothing else.
//
// Rent comes from the payslip (company housing) or a Bills expense that says
// rent. A bill photo is read for its amount, dates and usage and saved as a
// normal Bills expense, or joined to the payment already logged. The weather
// for the city picked here explains and predicts; only the city is sent.

const yen = (n) => formatJPY(Math.round(n || 0))
const short = (v) => `¥${new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(v)}`
const monthName = (period, style = 'short') =>
  new Date(Number(period.slice(0, 4)), Number(period.slice(5, 7)) - 1, 1).toLocaleDateString('en-GB', { month: style })
const MAX_PDF_BYTES = 6_000_000

const readAsDataUrl = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })

const blankBill = () => ({
  kind: null,
  company: '',
  amount: null,
  from: null,
  to: null,
  days: null,
  usage: null,
  unit: '',
  lastYearUsage: null,
  dueDate: null,
  period: null,
})

// The weather for every bill period, the last year, and the forecast.
function useTemps(city, items) {
  const [temps, setTemps] = useState(null)
  const earliest = useMemo(
    () => items.reduce((min, i) => (i.utility?.from && i.utility.from < min ? i.utility.from : min), '9999'),
    [items]
  )
  useEffect(() => {
    if (!city) return undefined
    let live = true
    const today = toDateInputValue(new Date())
    const floor = addDays(today, -3 * 365)
    const yearBack = addDays(today, -430)
    const from = earliest < yearBack ? (earliest > floor ? earliest : floor) : yearBack
    dailyTemps(city, from, addDays(today, 15)).then((t) => live && setTemps(t))
    return () => {
      live = false
    }
  }, [city, earliest])
  return city ? temps : null
}

export default function House() {
  const { user } = useAuth()
  const { toast } = useToast()
  const { settings, save: saveSettings } = useSettings()
  const expenses = useCollection('expenses')
  const income = useCollection('income')
  const fileRef = useRef(null)
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState(false)
  const [allowed, setAllowed] = useState(() => aiEnabled('bills'))
  const [draft, setDraft] = useState(null)
  const [allBills, setAllBills] = useState(false)
  const keyed = hasApiKey()

  const slips = useMemo(
    () => income.data.filter((r) => r.payslip?.period).map((r) => ({ ...r.payslip, kind: slipKind(r.payslip), id: r.id })),
    [income.data]
  )
  const items = useMemo(() => houseItems({ expenses: expenses.data, slips }), [expenses.data, slips])
  const now = new Date()
  const summary = houseSummary(items, { now })
  const months = houseMonths(items, { end: periodOf(now), months: 12 })
  const share = shareOfPay(items, slips, { end: periodOf(now) })
  const today = toDateInputValue(now)
  const due = dueSoon(items, today)
  const city = settings?.houseCity?.name ? cityByName(settings.houseCity.name) : null
  const temps = useTemps(city, items)
  const methods = paymentMethodsFor(settings?.accounts || [], 'JP')
  // An edit changes its own payment; only a new bill looks for one already in History.
  const found = useMemo(
    () => (!draft?.editId && draft?.bill?.kind && draft.bill.amount ? findBillMatch(expenses.data, draft.bill) : null),
    [draft, expenses.data]
  )
  const byId = useMemo(() => new Map(expenses.data.map((e) => [e.id, e])), [expenses.data])
  // Every bill read from paper, the newest payment first.
  const saved = useMemo(
    () => items.filter((i) => i.utility && i.source === 'expense').sort((a, b) => (b.day || '').localeCompare(a.day || '')),
    [items]
  )
  // A guessed match ("near") can be refused in the sheet: then it is a new payment.
  const match = found && !(draft?.separate && found.how === 'near') ? found : null
  const rent = items.filter((i) => i.kind === 'rent')
  const lastRent = [...rent].sort((a, b) => a.period.localeCompare(b.period)).at(-1)
  const year = summary.year
  const shown = UTILITY_KINDS.filter((k) => items.some((i) => i.kind === k))

  // The card the last bill of this kind was paid with, else the last Bills one.
  const usualMethod = (kind) => {
    const sameKind = expenses.data.filter((e) => e.category === 'Bills' && (!kind || e.utility?.kind === kind))
    const found = (sameKind.find((e) => methods.includes(e.paymentMethod)) || {}).paymentMethod
    return found || null
  }

  const openDraft = (bill, problems = []) =>
    setDraft({
      bill,
      problems,
      paymentMethod: usualMethod(bill.kind) || usualMethod(null) || methods[0] || '',
      // The day the money leaves. A bank debit happens on the due date, and a
      // payment dated then is the one a bank screenshot import recognises.
      // With no due date it is ASKED, never assumed: an old bill dated today
      // would show in History in the wrong month.
      date: bill.dueDate || '',
      separate: false,
    })

  const start = () => {
    if (!keyed || !allowed) {
      setAsking((a) => !a)
      return
    }
    fileRef.current?.click()
  }

  const agree = () => {
    setAiEnabled('bills', true)
    setAllowed(true)
    setAsking(false)
    fileRef.current?.click()
  }

  const handleFile = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!isOnline()) {
      toast('You are offline. Reading a bill needs the internet.')
      return
    }
    const pdf = file.type === 'application/pdf'
    if (pdf && file.size > MAX_PDF_BYTES) {
      toast('That PDF is too big. Take a photo of the bill instead.')
      return
    }
    setBusy(true)
    try {
      const dataUrl = pdf ? await readAsDataUrl(file) : await compressImage(file, { maxBytes: 1_500_000, sharp: true })
      const read = await extractBill(dataUrl)
      if (read.confidence < MIN_CONFIDENCE && !read.bill.amount) {
        toast('That does not look like a bill. Try a clearer photo, or type it in.')
      } else {
        openDraft(read.bill, read.problems)
      }
    } catch (err) {
      toast(`Could not read that. ${failureText(err)}`)
    } finally {
      setBusy(false)
    }
  }

  const editBill = (id) => {
    const expense = byId.get(id)
    if (expense) setDraft({ ...billDraftOf(expense), editId: id, problems: [], separate: false })
  }

  const historyDay = (iso) =>
    new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

  const save = () => {
    const bill = draft.bill
    const date = parseDateInput(draft.date)
    if (draft.editId) {
      const expense = byId.get(draft.editId)
      if (!expense || !date) {
        toast('Pick the day it was paid')
        return
      }
      queueOps(user.uid, billEditOps(expense, bill, { paymentMethod: draft.paymentMethod, date }), {
        label: `${KIND_LABEL[bill.kind]} bill · ${yen(bill.amount)}`,
      })
      toast(`✓ ${KIND_LABEL[bill.kind]} bill updated · in History on ${historyDay(draft.date)}`)
      setDraft(null)
      return
    }
    if (!match && !date) {
      toast('Pick the day it was paid')
      return
    }
    const { ops, how } = billSaveOps(bill, { expenses: expenses.data, paymentMethod: draft.paymentMethod, date, separate: draft.separate })
    queueOps(user.uid, ops, { label: `${KIND_LABEL[bill.kind]} bill · ${yen(bill.amount)}` })
    toast(
      how === 'same'
        ? `✓ ${KIND_LABEL[bill.kind]} bill updated · ${yen(bill.amount)}`
        : how
          ? `✓ ${KIND_LABEL[bill.kind]} bill added to the payment in History · ${yen(bill.amount)}`
          : `✓ ${KIND_LABEL[bill.kind]} bill saved · in History on ${new Date(`${draft.date}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`
    )
    setDraft(null)
  }

  // Deleting a bill deletes its payment, so History and this page stay the same.
  // Undo puts the very same record back. A payment shared with a household
  // group is deleted from History instead, where the group's side goes too.
  const removeBill = () => {
    const expense = byId.get(draft?.editId)
    if (!expense) return
    const { id, ...record } = expense
    queueOps(user.uid, [{ op: 'delete', name: 'expenses', id }], { label: `Delete ${KIND_LABEL[expense.utility?.kind] || ''} bill` })
    setDraft(null)
    toast(`${KIND_LABEL[expense.utility?.kind] || 'The'} bill deleted, from History too`, {
      actionLabel: 'Undo',
      onAction: () => queueOps(user.uid, [{ op: 'set', name: 'expenses', id, data: record }], { label: 'Undo delete' }),
    })
  }

  const pickCity = (name) => {
    const c = cityByName(name)
    saveSettings({ houseCity: c ? { name: c.name, lat: c.lat, lon: c.lon } : null })
  }

  const bars = months.map((m) => ({ ...m, label: monthName(m.period) }))
  const ct = chartTheme()
  const change = summary.lastMonth.total && summary.average ? summary.lastMonth.total - summary.average : null

  return (
    <div className="space-y-5 pb-16 lg:pb-0">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-white">House</h1>
        <p className="text-xs text-gray-400">Only what your home costs: rent and bills. Food and shopping are not counted.</p>
      </div>

      <input ref={fileRef} type="file" accept="image/*,application/pdf" onChange={handleFile} aria-label="Bill photo or PDF" className="hidden" />
      <div className="card space-y-3 p-4">
        <button
          type="button"
          onClick={start}
          disabled={busy}
          className="btn-primary flex w-full items-center justify-center gap-2 py-3 text-sm disabled:opacity-50"
        >
          {busy ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />}
          {busy ? 'Reading the bill…' : 'Upload a bill'}
        </button>
        <p className="text-[11px] text-gray-500 dark:text-gray-400">
          Electricity, gas, water or internet. A photo or PDF of the bill or the usage notice. You check the figures
          before anything is saved. If you already logged the payment, the bill joins it.
        </p>
        {asking && !keyed && <GeminiKey />}
        {asking && keyed && (
          <div className="space-y-2 rounded-xl bg-amber-500/10 p-3">
            <p className="text-xs leading-relaxed text-amber-300">
              The bill is sent to Google’s Gemini to be read. On its free plan Google may use it to improve its products.
              Only the amount, dates and usage are kept, never your name, address or customer number.
            </p>
            <div className="flex gap-2">
              <button type="button" onClick={() => setAsking(false)} className="btn-ghost min-h-11 flex-1 text-sm">
                Not now
              </button>
              <button type="button" onClick={agree} className="btn-primary min-h-11 flex-1 text-sm">
                OK, choose bill
              </button>
            </div>
          </div>
        )}
        <button
          type="button"
          onClick={() => openDraft(blankBill())}
          className="min-h-11 w-full text-xs font-medium text-gray-500 underline-offset-4 hover:underline dark:text-gray-400"
        >
          No photo? Type a bill in
        </button>
      </div>

      {items.length === 0 ? (
        <EmptyState
          icon="🏠"
          title="No house costs yet"
          hint="Upload a bill above. Rent taken from your payslip (company housing) shows here by itself."
        />
      ) : (
        <>
          {/* ---- The month, the usual month, the share of pay ------------- */}
          <section className="card space-y-3 p-4" aria-label="House costs">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-gray-100">
              <HouseIcon size={14} aria-hidden="true" /> What the house costs
            </h2>
            <div className="grid grid-cols-3 gap-2 text-center">
              <Figure label={`${monthName(summary.thisMonth.period, 'long')} so far`} value={yen(summary.thisMonth.total)} />
              <Figure label={monthName(summary.lastMonth.period, 'long')} value={yen(summary.lastMonth.total)} />
              <Figure
                label="Usual month"
                value={summary.average != null ? yen(summary.average) : '—'}
                sub={summary.monthsCounted ? `over ${summary.monthsCounted} month${summary.monthsCounted === 1 ? '' : 's'}` : ''}
              />
            </div>
            {change != null && Math.abs(change) >= 500 && (
              <p className="text-[11px] text-gray-500 dark:text-gray-400">
                {monthName(summary.lastMonth.period, 'long')} was {yen(Math.abs(change))} {change > 0 ? 'more' : 'less'} than usual.
              </p>
            )}
            {share && (
              <p className="rounded-xl bg-gray-100/80 p-2.5 text-xs text-gray-700 dark:bg-neutral-800/50 dark:text-gray-200">
                The house takes <span className="font-bold">{Math.round(share.share * 100)}%</span> of your take-home pay
                ({yen(share.house)} of {yen(share.pay)}, over {share.months} month{share.months === 1 ? '' : 's'} with a payslip).
              </p>
            )}

            <div>
              <div className="h-48" role="img" aria-label="House costs each month, by kind">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={bars} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={ct.grid} />
                    <XAxis dataKey="label" fontSize={10} stroke={ct.tick} interval={0} />
                    <YAxis fontSize={10} stroke={ct.tick} tickFormatter={short} width={48} />
                    <Tooltip formatter={(v) => yen(v)} contentStyle={ct.tooltip} cursor={{ fill: 'rgba(255,255,255,0.04)' }} />
                    {HOUSE_KINDS.map((k, i) => (
                      <Bar
                        key={k}
                        dataKey={k}
                        name={KIND_LABEL[k]}
                        stackId="house"
                        fill={HOUSE_COLORS[k]}
                        radius={i === HOUSE_KINDS.length - 1 ? [4, 4, 0, 0] : 0}
                      />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <p className="mt-1 text-[10px] text-gray-400 dark:text-gray-500">
                {HOUSE_KINDS.map((k) => (
                  <span key={k} className="mr-2 inline-block">
                    <span style={{ color: HOUSE_COLORS[k] }}>■</span> {KIND_LABEL[k].toLowerCase()}
                  </span>
                ))}
              </p>
            </div>

            <div className="rounded-xl bg-gray-100/80 p-3 text-xs dark:bg-neutral-800/50">
              <p className="font-semibold text-gray-700 dark:text-gray-200">
                {year} so far: {yen(summary.yearTotal)}
              </p>
              {HOUSE_KINDS.filter((k) => summary.byKind[k] > 0).map((k) => (
                <div key={k} className="mt-1.5">
                  <div className="flex justify-between gap-2 text-[11px] text-gray-600 dark:text-gray-300">
                    <span>{KIND_LABEL[k]}</span>
                    <span className="font-medium tabular-nums">{yen(summary.byKind[k])}</span>
                  </div>
                  <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-gray-200 dark:bg-neutral-700">
                    <span
                      className="block h-full"
                      style={{ width: `${(summary.byKind[k] / summary.yearTotal) * 100}%`, background: HOUSE_COLORS[k] }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* ---- Bills to pay ---------------------------------------------- */}
          {due.length > 0 && (
            <section className="card space-y-2 p-4" aria-label="Bills to pay">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-gray-100">
                <CalendarClock size={14} aria-hidden="true" /> Bills to pay
              </h2>
              {due.map((b) => {
                const Icon = KIND_ICON[b.kind]
                return (
                  <p key={b.id} className="flex items-center gap-2 text-xs text-gray-700 dark:text-gray-200">
                    <Icon size={13} style={{ color: HOUSE_COLORS[b.kind] }} aria-hidden="true" />
                    <span className="flex-1">
                      {KIND_LABEL[b.kind]} · due{' '}
                      {new Date(`${b.utility.dueDate}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                    </span>
                    <span className="font-semibold tabular-nums">{yen(b.amount)}</span>
                  </p>
                )
              })}
            </section>
          )}

          {/* ---- Every bill, with the day it is in History ------------------ */}
          {saved.length > 0 && (
            <section className="card space-y-1 p-4" aria-label="Your bills">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-gray-100">
                <FileText size={14} aria-hidden="true" /> Your bills
              </h2>
              <p className="text-[11px] text-gray-500 dark:text-gray-400">
                Each one is a payment in History on the day shown. Tap the pencil to check or change it.
              </p>
              <ul className="divide-y divide-gray-200 dark:divide-white/5">
                {(allBills ? saved : saved.slice(0, 6)).map((b) => {
                  const Icon = KIND_ICON[b.kind]
                  const e = byId.get(b.id)
                  const span = b.utility.from && b.utility.to
                    ? `${new Date(`${b.utility.from}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} – ${new Date(`${b.utility.to}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`
                    : b.utility.period
                      ? `${monthName(b.utility.period, 'long')} bill`
                      : 'no dates'
                  return (
                    <li key={b.id} className="flex items-center gap-2 py-2">
                      <Icon size={14} style={{ color: HOUSE_COLORS[b.kind] }} aria-hidden="true" className="shrink-0" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm text-gray-900 dark:text-gray-100">
                          {KIND_LABEL[b.kind]} · {span}
                        </span>
                        <span className="block truncate text-[11px] text-gray-500 dark:text-gray-400">
                          In History on {b.day ? historyDay(b.day) : '—'}
                          {e?.paymentMethod ? ` · ${e.paymentMethod}` : ''}
                        </span>
                      </span>
                      <span className="shrink-0 text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">{yen(b.amount)}</span>
                      <button
                        type="button"
                        onClick={() => editBill(b.id)}
                        aria-label={`Edit the ${KIND_LABEL[b.kind].toLowerCase()} bill, ${span}`}
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-gray-400 transition-transform active:scale-90 hover:text-indigo-400 touch-manipulation"
                      >
                        <Pencil size={14} />
                      </button>
                    </li>
                  )
                })}
              </ul>
              {saved.length > 6 && (
                <button
                  type="button"
                  onClick={() => setAllBills((v) => !v)}
                  className="min-h-11 w-full text-xs font-medium text-indigo-500 dark:text-indigo-300"
                >
                  {allBills ? 'Show fewer' : `Show all ${saved.length} bills`}
                </button>
              )}
            </section>
          )}

          {/* ---- Rent ------------------------------------------------------ */}
          {lastRent && (
            <section className="card flex items-center justify-between gap-2 p-4" aria-label="Rent">
              <span>
                <span className="block text-sm font-semibold text-gray-900 dark:text-gray-100">Rent</span>
                <span className="block text-[11px] text-gray-500 dark:text-gray-400">
                  {lastRent.source === 'payslip' ? 'Taken from your payslip' : lastRent.company} · {monthName(lastRent.period, 'long')}
                </span>
              </span>
              <span className="text-sm font-bold tabular-nums text-gray-900 dark:text-gray-100">{yen(lastRent.amount)}</span>
            </section>
          )}

          {/* ---- Weather --------------------------------------------------- */}
          <section className="card space-y-2 p-4" aria-label="Weather">
            <label className="flex items-center justify-between gap-2 text-sm font-semibold text-gray-900 dark:text-gray-100">
              <span className="flex items-center gap-2">
                <CloudSun size={14} aria-hidden="true" /> Weather for
              </span>
              <select value={city?.name || ''} onChange={(e) => pickCity(e.target.value)} className="input max-w-40 py-1.5">
                <option value="">Pick your city</option>
                {CITIES.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <p className="text-[11px] text-gray-500 dark:text-gray-400">
              {city
                ? temps && Object.keys(temps).length === 0
                  ? 'Weather is not available right now. It will try again later.'
                  : 'Used to explain your electricity and gas bills and to guess the next ones. Only the city is sent to Open-Meteo, never your bills.'
                : 'Pick the nearest city to see how the weather moved your bills. Only the city is sent to Open-Meteo, never your bills.'}
            </p>
          </section>

          {/* ---- Each bill ------------------------------------------------- */}
          {shown.map((k) => (
            <BillKind
              key={k}
              kind={k}
              bills={billsOf(items, k)}
              paid={items.filter((i) => i.kind === k && i.period.startsWith(year))}
              temps={temps}
              hasCity={Boolean(city)}
              onEdit={editBill}
            />
          ))}
        </>
      )}

      {draft && (
        <BillReview
          draft={draft}
          methods={
            draft.paymentMethod && !methods.includes(draft.paymentMethod) ? [draft.paymentMethod, ...methods] : methods
          }
          match={found}
          editing={Boolean(draft.editId)}
          onDelete={draft.editId && !byId.get(draft.editId)?.groupEntryId ? removeBill : undefined}
          onEdit={(fn) => setDraft((d) => fn(d))}
          onSave={save}
          onClose={() => setDraft(null)}
        />
      )}
    </div>
  )
}

function Figure({ label, value, sub }) {
  return (
    <div className="rounded-xl bg-gray-100/80 p-2.5 dark:bg-neutral-800/50">
      <p className="text-sm font-bold tabular-nums text-gray-900 dark:text-gray-100">{value}</p>
      <p className="text-[10px] text-gray-500 dark:text-gray-400">{label}</p>
      {sub && <p className="text-[10px] tabular-nums text-gray-400">{sub}</p>}
    </div>
  )
}

