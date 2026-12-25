import { useMemo, useRef, useState } from 'react'
import { Upload, Loader2, TriangleAlert, Trash2, Send, Pencil } from 'lucide-react'
import { useCollection } from '../hooks/useCollection'
import { useSettings } from '../hooks/useSettings'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import { useUndoableDelete } from '../hooks/useUndoableDelete'
import { queueOps } from '../lib/firestore'
import { compressImage } from '../lib/imageCompress'
import { extractPayslip, PAYSLIP_PROMPT } from '../lib/payslipExtract'
import { aiEnabled, isAvailable, hasApiKey, failureText } from '../lib/ai'
import { formatJPY, formatINR, toDate } from '../lib/format'
import { readPayslipPdf, checkParsedPayslip, toNumber } from '../lib/payslipParse'
import { englishFor, jaFor, lineName } from '../lib/payslipTerms'
import { ENGLISH_PROMPT, hasJapanese, toEnglish } from '../lib/toEnglish'
import { payslipFileKind } from '../lib/payslip'
import { previousSlip, slipFigures, slipKind, slipLines, slipYears, whyChanged } from '../lib/payslipBook'
import { salaryIncomeFor, payslipSaveOps, payslipDeleteOps } from '../lib/salary'
import {
  monthlyPayAndSend,
  sendingSummary,
  detectDeductionSteps,
  netOf,
  grossOf,
} from '../lib/payslipAnalysis'
import EmptyState from '../components/ui/EmptyState'
import Skeleton from '../components/ui/Skeleton'
import BottomSheet from '../components/ui/BottomSheet'
import GeminiKey from '../components/ai/GeminiKey'
import PayYear from '../components/payslips/PayYear'
import PayTable from '../components/payslips/PayTable'
import ScanChoiceSheet from '../components/payslips/ScanChoiceSheet'

// Payslips: upload one a month, keep the figures, throw the file away.
//
// The slip is read ON THIS DEVICE. A payroll PDF is real text at known
// coordinates, so lib/payslipParse.js reads it exactly — offline, free, and
// unable to invent a number, which matters more here than anywhere else in the
// app. Gemini is only a fallback for a scan or a layout the parser does not
// recognise, and typing it in by hand is the fallback after that.
//
// Every line is stored exactly as the employer printed it, with an English
// gloss beside it. Forcing this employer's 支度金 and 社宅使用料 into a tidy
// fixed schema would file most of the slip under "Other".
//
// A slip lives on the INCOME record it describes — the same collection the
// salary lands in — so backups and CSV keep working untouched.

const periodLabel = (period) => {
  const [y, m] = String(period || '').split('-')
  if (!y || !m) return period || '—'
  return new Date(Number(y), Number(m) - 1, 1).toLocaleDateString('en-GB', {
    month: 'short',
    year: 'numeric',
  })
}

const readAsDataUrl = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(new Error('could not read that file'))
    reader.readAsDataURL(file)
  })

const yen = (n) => formatJPY(Math.round(n || 0))
const signed = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${yen(Math.abs(n))}`

// A typed amount. The text is kept as typed so "-" and "1." can be entered;
// the number is what every sum reads, and a trailing "." still counts.
const typedAmount = (value) => (value === '' ? null : toNumber(String(value).replace(/\.$/, '')))

// Only the figures are kept. The parser's own bookkeeping (ok / reason /
// parsed) never reaches the database, and neither does the file it came from.
const stripMeta = (parsed) => ({
  kind: parsed.kind === 'bonus' ? 'bonus' : 'salary',
  period: parsed.period,
  payments: parsed.payments,
  deductions: parsed.deductions,
  attendance: parsed.attendance,
  totals: parsed.totals,
})

// Payslips arrive for the month just gone, so that is the month to open on —
// an empty month field renders as "---------  ----", which reads as broken
// rather than as waiting for you.
const lastMonth = () => {
  const d = new Date()
  d.setDate(1)
  d.setMonth(d.getMonth() - 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

// Amounts start EMPTY, not at 0. A zero in a money field looks like a figure
// somebody entered, and on a payslip that is exactly the confusion to avoid.
const blankSlip = () => ({
  kind: 'salary',
  period: lastMonth(),
  payments: [{ ja: '', en: 'Base pay', amount: null }],
  deductions: [{ ja: '', en: 'Income tax', amount: null }],
  attendance: [],
  totals: {},
})

export default function Payslips() {
  const income = useCollection('income')
  const transfers = useCollection('transfers')
  // Yen spending for the same months, so "what was left" is a real figure
  // rather than take-home minus remittances.
  const expenses = useCollection('expenses')
  // A bonus slip books a windfall; deleting the slip takes it too.
  const windfalls = useCollection('windfalls')
  const { settings } = useSettings()
  const { user } = useAuth()
  const { toast } = useToast()
  const fileRef = useRef(null)

  const [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState(null) // { slip, problems[], source, account? }
  // A page with no text (a scan or a photo): typed in unless you choose Gemini.
  const [scan, setScan] = useState(null) // { file, kind: 'pdf' | 'photo' }
  const [openMonth, setOpenMonth] = useState(null)
  const [pickedYear, setPickedYear] = useState(null)

  // Salary is yen, so only a yen account can receive it.
  const accounts = settings?.accounts
  const jpAccounts = useMemo(
    () => (accounts || []).filter((a) => (a.country || 'JP') === 'JP'),
    [accounts]
  )

  const slips = useMemo(
    () =>
      income.data
        .filter((r) => r.payslip?.period)
        .map((r) => ({ ...r.payslip, kind: slipKind(r.payslip), id: r.id }))
        .sort((a, b) => a.period.localeCompare(b.period) || a.kind.localeCompare(b.kind)),
    [income.data]
  )
  const years = useMemo(() => slipYears(slips), [slips])
  const year = years.includes(pickedYear) ? pickedYear : years[0]

  const rows = useMemo(
    () => monthlyPayAndSend({ slips, transfers: transfers.data, expenses: expenses.data, accounts: accounts || [] }),
    [slips, transfers.data, expenses.data, accounts]
  )

  // An AI read is filed under the labels this employer already prints.
  const knownLabels = useMemo(
    () => slips.flatMap((s) => [...(s.payments || []), ...(s.deductions || [])]).map((l) => l.ja),
    [slips]
  )
  const fromAi = async (result) => ({ slip: await withEnglish(result.slip), problems: result.problems || [], source: 'ai' })
  const summary = useMemo(() => sendingSummary(rows), [rows])
  // Deductions that changed rate and stayed changed — 住民税 starting in June,
  // 社会保険 re-graded in September. Both are easy to miss on a slip you skim.
  const steps = useMemo(() => detectDeductionSteps(slips), [slips])

  const pick = () => fileRef.current?.click()

  // Every line gets its English before you see it, from the words this app
  // already knows, on this device. A name it does not know stays in Japanese:
  // nothing is sent to Gemini unless you ask on the review sheet, where you
  // see the exact words first (LineNamesAsk). You can also rename by hand.
  const withEnglish = async (slip) => {
    const fill = (lines = []) => lines.map((l) => ({ ...l, en: l.en || englishFor(l.ja?.trim() || '') || l.ja }))
    return { ...slip, payments: fill(slip.payments), deductions: fill(slip.deductions), attendance: fill(slip.attendance) }
  }

  const handleFile = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return

    const kind = payslipFileKind(file)
    if (kind === 'unsupported') {
      toast('Upload a PDF or a photo of the payslip')
      return
    }

    setBusy(true)
    try {
      // 1 — on this device. Nothing leaves, nothing costs, nothing is guessed.
      if (kind === 'pdf' || kind === 'pdf-too-big') {
        const local = await readPayslipPdf(file)
        if (local.ok || (local.payments?.length && local.period)) {
          setDraft({ slip: await withEnglish(stripMeta(local)), problems: local.problems || [], source: 'local' })
          setBusy(false)
          return
        }
        // 2 — a scan, or a layout the parser does not know: typed in by
        //     default. Gemini only if you ask, after seeing exactly what would
        //     be sent (ScanChoiceSheet). A 12MB file is too big to send.
        setScan({ file, kind: 'pdf', scanned: Boolean(local.scanned), tooBig: kind === 'pdf-too-big' })
        setBusy(false)
        return
      }

      // A photograph: typed in, or sent to Gemini if you choose to.
      setScan({ file, kind: 'photo' })
    } catch (error) {
      toast(`Could not read that. ${failureText(error)}`)
      setDraft({ slip: blankSlip(), problems: [], source: 'manual' })
    } finally {
      setBusy(false)
    }
  }

  // Exactly the bytes that would go to Gemini, made before you are asked:
  // the PDF as picked, or the photo after shrinking.
  const prepareScan = async ({ file, kind }) => {
    // Sharp: a payslip is rows of small print.
    const dataUrl = kind === 'pdf' ? await readAsDataUrl(file) : await compressImage(file, { maxBytes: 1_500_000, sharp: true })
    return { dataUrl, bytes: Math.round((dataUrl.length - dataUrl.indexOf(',') - 1) * 0.75) }
  }

  // Only after "Send to Gemini" on the preview.
  const sendScan = async ({ dataUrl }) => {
    try {
      const result = await extractPayslip(dataUrl, { known: knownLabels })
      setDraft(await fromAi(result))
    } catch (error) {
      toast(`Could not read that. ${failureText(error)}`)
      setDraft({ slip: blankSlip(), problems: [], source: 'manual' })
    }
    setScan(null)
  }

  const editDraft = (mutate) =>
    setDraft((d) => {
      const slip = mutate(structuredClone(d.slip))
      return { ...d, slip, problems: checkParsedPayslip(slip).problems }
    })

  // The salary a draft would land on: a slip already saved for the month, or
  // the salary logged from the Home card that month.
  const linked = draft
    ? salaryIncomeFor(income.data, draft.slip.period, { net: netOf(draft.slip), kind: slipKind(draft.slip) })
    : null
  const draftAccount = draft
    ? (draft.account ?? linked?.account ?? jpAccounts[0]?.label ?? '')
    : ''

  // Saved on the phone at once; the upload carries on by itself and a refusal
  // shows in the sync card. Only a failure to queue keeps the sheet open.
  const save = () => {
    // A row with no label or no figure was a row someone started and left; it
    // is noise in the database and noise in every trend built on it.
    // A line typed in English is stored under its Japanese term when there is
    // one, so it lines up with the same line read off a PDF in another month.
    const clean = (lines = []) =>
      lines
        .filter((l) => (l.ja || l.en || '').trim() && Number.isFinite(l.amount))
        .map((l) => {
          const en = (l.en || '').trim() || englishFor(l.ja)
          return { ja: (l.ja || '').trim() || jaFor(en) || en, en, amount: l.amount }
        })
    // Attendance is kept because a zero there is real ("no days absent") —
    // but only if the employer fills that section in at all. A slip printing
    // twenty untouched zeros is an unused part of the form, not twenty facts.
    const attendance = clean(draft.slip.attendance)
    const slip = {
      kind: slipKind(draft.slip),
      period: draft.slip.period,
      payments: clean(draft.slip.payments),
      deductions: clean(draft.slip.deductions),
      attendance: attendance.some((a) => a.amount !== 0) ? attendance : [],
      totals: draft.slip.totals || {},
    }
    // The amount that actually reached the account, NOT gross — an in-kind
    // benefit added and deducted back would otherwise inflate every balance.
    const net = netOf(slip)
    if (!slip.period) {
      toast('Set the pay month first')
      return
    }
    if (!Number.isFinite(net)) {
      toast('Set the net pay — that is the figure your balances follow')
      return
    }
    // One salary per month: re-uploading corrects it, and a salary already
    // logged from the Home card gets the slip rather than a twin.
    const existing = salaryIncomeFor(income.data, slip.period, { net, kind: slip.kind })
    const ops = payslipSaveOps({
      slip,
      net,
      gross: grossOf(slip),
      existing,
      account: draftAccount,
      settings: settings || {},
    })
    try {
      queueOps(user.uid, ops, { label: `${slip.kind === 'bonus' ? 'Bonus slip' : 'Payslip'} ${periodLabel(slip.period)} · ${yen(net)}` })
    } catch (err) {
      toast(`⚠️ Could not save that payslip — ${err?.message || 'try again'}`)
      return
    }
    toast(`✓ ${periodLabel(slip.period)}${slip.kind === 'bonus' ? ' bonus' : ''} saved · ${yen(net)}`)
    setDraft(null)
  }

  // Never waits on the server: the delete is queued like any save.
  const removeSlip = (id) => {
    const record = income.data.find((r) => r.id === id)
    const ops = payslipDeleteOps(record, { windfalls: windfalls.data })
    if (ops.length === 0) return
    try {
      queueOps(user.uid, ops, { label: `Delete payslip ${periodLabel(record.payslip?.period)}` })
    } catch {
      toast('⚠️ Could not delete that payslip')
    }
  }
  const slipUndo = useUndoableDelete(removeSlip, 'Payslip')

  if (income.loading) return <Skeleton className="h-64 w-full" />

  return (
    <div className="space-y-5 pb-16 lg:pb-0">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-white">Payslips</h1>
        <p className="text-xs text-gray-400">
          Every item in English. A PDF is read on your phone; the file is never stored.
        </p>
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="image/*,application/pdf"
        onChange={handleFile}
        className="hidden"
      />
      <div className="card space-y-3 p-4">
        <button
          type="button"
          onClick={pick}
          disabled={busy}
          className="btn-primary flex w-full items-center justify-center gap-2 py-3 text-sm disabled:opacity-50"
        >
          {busy ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />}
          {busy ? 'Reading…' : 'Upload a payslip'}
        </button>
        <p className="text-[11px] text-gray-500 dark:text-gray-400">
          Salary or bonus slip. A payroll PDF is read here on your phone and nothing is
          uploaded. A photo or a scan is typed in, unless you choose to let Gemini read it
          after seeing exactly what would be sent. Either way you check every line before saving.
        </p>
        {!hasApiKey() && (
          <div className="space-y-1.5">
            <p className="text-[11px] text-gray-500 dark:text-gray-400">Photos need your Gemini key (PDFs do not):</p>
            <GeminiKey />
          </div>
        )}
        <button
          type="button"
          onClick={() => setDraft({ slip: blankSlip(), problems: [], source: 'manual' })}
          className="min-h-11 w-full text-xs font-medium text-gray-500 underline-offset-4 hover:underline dark:text-gray-400"
        >
          No PDF? Type one in by hand
        </button>
      </div>

      {/* ---- The year, and every line month by month ----------------------- */}
      {year && (
        <PayYear slips={slips} year={year} years={years} onYear={setPickedYear} onOpenMonth={setOpenMonth} />
      )}
      {year && <PayTable slips={slips} year={year} />}

      {/* ---- Earned → sent home → kept ------------------------------------ */}
      {summary.monthsPaid > 0 && <SendingPanel rows={rows} summary={summary} onOpen={setOpenMonth} />}

      {/* ---- Rate changes -------------------------------------------------- */}
      {steps.length > 0 && <StepsPanel steps={steps} />}

      {/* ---- The slips ----------------------------------------------------- */}
      {slips.length === 0 ? (
        <EmptyState
          icon="📄"
          title="No payslips yet"
          hint="Upload the PDF your payroll portal gives you — it reads in a second, without leaving your phone."
        />
      ) : (
        <div className="card divide-y divide-gray-200 dark:divide-white/5">
          {[...slips].reverse().map((slip) => {
            if (slipUndo.pendingIds.has(slip.id)) return null
            const net = netOf(slip)
            return (
              <div key={slip.id} className="flex items-center gap-2 p-3">
                <button
                  type="button"
                  onClick={() => setOpenMonth(slip.period)}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-gray-900 dark:text-gray-100">
                      {periodLabel(slip.period)}
                      {slip.kind === 'bonus' && (
                        <span className="ml-1.5 rounded-full bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-medium text-indigo-500 dark:text-indigo-300">
                          Bonus
                        </span>
                      )}
                    </span>
                    <span className="block text-[11px] text-gray-500 dark:text-gray-400">
                      {slip.payments?.length || 0} payment lines · {slip.deductions?.length || 0} deductions
                    </span>
                  </span>
                  <span className="shrink-0 text-sm font-bold tabular-nums text-gray-900 dark:text-gray-100">
                    {yen(net)}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => slipUndo.requestDelete(slip.id)}
                  aria-label={`Delete the ${periodLabel(slip.period)} ${slip.kind === 'bonus' ? 'bonus slip' : 'payslip'}`}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-gray-400 transition-transform active:scale-90 hover:text-red-500 touch-manipulation"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            )
          })}
        </div>
      )}

      {scan && (
        <ScanChoiceSheet
          scan={scan}
          aiReady={!scan.tooBig && aiEnabled('payslips') && isAvailable('payslips')}
          aiOffReason={
            scan.tooBig
              ? 'This PDF is too big to send to Gemini.'
              : hasApiKey()
                ? 'Gemini reading is off. You can turn it on in Settings.'
                : 'To let Gemini read it, add your Gemini key below the upload button.'
          }
          prompt={PAYSLIP_PROMPT}
          onPrepare={prepareScan}
          onSend={sendScan}
          onType={() => {
            setScan(null)
            setDraft({ slip: blankSlip(), problems: [], source: 'manual' })
          }}
          onClose={() => setScan(null)}
        />
      )}

      {draft && (
        <ReviewSheet
          draft={draft}
          accounts={jpAccounts}
          account={draftAccount}
          onAccount={(account) => setDraft((d) => ({ ...d, account }))}
          linked={linked}
          onEdit={editDraft}
          onSave={save}
          onUpload={() => {
            setDraft(null)
            pick()
          }}
          onClose={() => setDraft(null)}
        />
      )}

      {openMonth && (
        <MonthSheet
          period={openMonth}
          slips={slips}
          row={rows.find((r) => r.period === openMonth)}
          onClose={() => setOpenMonth(null)}
        />
      )}
    </div>
  )
}

// ---- Earned → sent → kept ---------------------------------------------------

function SendingPanel({ rows, summary, onOpen }) {
  const pct = (v) => (Number.isFinite(v) ? `${Math.round(v * 100)}%` : '—')
  const total = Math.max(summary.totalNet, summary.totalSent + summary.totalSpent, 1)
  return (
    <div className="card space-y-3 p-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-gray-100">
        <Send size={14} aria-hidden="true" /> Where the money went
      </h2>
      <p className="-mt-1 text-[11px] text-gray-500 dark:text-gray-400">
        Across {summary.monthsPaid} month{summary.monthsPaid === 1 ? '' : 's'} of payslips
      </p>

      {/* The four figures that answer it: what came in, what went home, what
          was spent here, what survived. Sent home carries BOTH currencies —
          the yen that left and the rupees that arrived are different numbers
          and both matter. */}
      <div className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
        <Stat label="Income (take-home)" value={yen(summary.totalNet)} />
        <Stat
          label="Sent home"
          value={yen(summary.totalSent)}
          sub={summary.totalReceived > 0 ? formatINR(Math.round(summary.totalReceived)) : pct(summary.sentPct)}
          subStrong={summary.totalReceived > 0}
        />
        <Stat label="Spent here" value={yen(summary.totalSpent)} sub={pct(summary.spentPct)} bad />
        <Stat
          label="Left over"
          value={yen(summary.totalLeft)}
          sub={pct(summary.leftPct)}
          good={summary.totalLeft >= 0}
          bad={summary.totalLeft < 0}
        />
      </div>

      {/* The same four numbers, to scale. */}
      <div>
        <div className="flex h-2.5 overflow-hidden rounded-full bg-gray-200 dark:bg-neutral-700">
          <span
            className="h-full bg-indigo-300"
            style={{ width: `${(summary.totalSent / total) * 100}%` }}
          />
          <span
            className="h-full bg-rose-500"
            style={{ width: `${(summary.totalSpent / total) * 100}%` }}
          />
          <span
            className="h-full bg-emerald-500"
            style={{ width: `${(Math.max(0, summary.totalLeft) / total) * 100}%` }}
          />
        </div>
        <p className="mt-1 text-[10px] text-gray-400 dark:text-gray-500">
          <span className="text-indigo-300">■ sent home</span>{' '}
          <span className="text-rose-500">■ spent here</span>{' '}
          <span className="text-emerald-500">■ left over</span>
        </p>
      </div>

      {summary.totalReceived > 0 && (
        <p className="text-[11px] text-gray-500 dark:text-gray-400">
          Your family received{' '}
          <span className="font-semibold text-gray-700 dark:text-gray-200">
            {formatINR(Math.round(summary.totalReceived))}
          </span>{' '}
          for the {yen(summary.totalSent)} you sent — an effective ₹
          {summary.avgRate?.toFixed(3)} per ¥1 after fees
          {summary.totalFees > 0 && <> ({yen(summary.totalFees)} of fees)</>}.
        </p>
      )}

      {/* The one lever available: when you send. */}
      {summary.best && summary.worst && summary.best.period !== summary.worst.period && (
        <p className="rounded-lg bg-gray-100/70 px-3 py-2 text-[11px] text-gray-600 dark:bg-neutral-800/50 dark:text-gray-300">
          Best rate was <b>{periodLabel(summary.best.period)}</b> at ₹{summary.best.rate.toFixed(3)},
          worst <b>{periodLabel(summary.worst.period)}</b> at ₹{summary.worst.rate.toFixed(3)}.
          {summary.rupeesLostToTiming > 0 && (
            <>
              {' '}
              Sending everything at your best rate would have been about{' '}
              <b>{formatINR(summary.rupeesLostToTiming)}</b> more.
            </>
          )}
        </p>
      )}

      <div className="space-y-1">
        {[...rows].reverse().map((r) => (
          <button
            key={r.period}
            type="button"
            onClick={() => onOpen(r.period)}
            className="flex min-h-11 w-full items-center gap-2 rounded-lg px-1 text-left transition-colors hover:bg-gray-100/60 dark:hover:bg-white/5"
          >
            <span className="w-20 shrink-0 text-xs font-medium text-gray-700 dark:text-gray-200">
              {periodLabel(r.period)}
            </span>
            {/* Sent / spent / left, to scale, so a heavy month is seen not read. */}
            <span className="flex h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-gray-200 dark:bg-neutral-700">
              {Number.isFinite(r.net) && r.net > 0 && (
                <>
                  <span
                    className="h-full bg-indigo-500"
                    style={{ width: `${Math.min(100, (r.sent / r.net) * 100)}%` }}
                  />
                  <span
                    className="h-full bg-rose-500"
                    style={{ width: `${Math.min(100, (r.spent / r.net) * 100)}%` }}
                  />
                  <span className="h-full flex-1 bg-emerald-500/70" />
                </>
              )}
            </span>
            <span className="w-40 shrink-0 text-right text-[11px] tabular-nums text-gray-500 dark:text-gray-400">
              {r.sent > 0 && (
                <span className="text-indigo-500 dark:text-indigo-400">{yen(r.sent)}</span>
              )}
              {r.sent > 0 && r.spent > 0 && ' · '}
              {r.spent > 0 && <span className="text-rose-500 dark:text-rose-400">{yen(r.spent)}</span>}
              {r.sent === 0 && r.spent === 0 && '—'}
            </span>
          </button>
        ))}
      </div>
      <p className="text-[10px] text-gray-400 dark:text-gray-500">
        Each bar is that month's take-home, split three ways. Rupee spending is not in these
        figures — it is other money.
      </p>
    </div>
  )
}

function Stat({ label, value, sub, good, bad, subStrong }) {
  const tone = good
    ? 'text-emerald-600 dark:text-emerald-400'
    : bad
      ? 'text-rose-500 dark:text-rose-400'
      : 'text-gray-900 dark:text-gray-100'
  return (
    <div className="rounded-xl bg-gray-100/80 p-2.5 dark:bg-neutral-800/50">
      <p className={`text-sm font-bold tabular-nums ${tone}`}>{value}</p>
      <p className="text-[10px] text-gray-500 dark:text-gray-400">{label}</p>
      {sub && (
        // The rupee figure is not a footnote — it is the number that matters to
        // the people receiving it, so it is set as strongly as the yen above.
        <p
          className={`text-[10px] tabular-nums ${
            subStrong ? 'font-semibold text-gray-600 dark:text-gray-300' : 'text-gray-400'
          }`}
        >
          {sub}
        </p>
      )}
    </div>
  )
}

// ---- One month, in full -----------------------------------------------------

// Deductions that changed rate and kept the new one.
//
// The two that matter here are both invisible until they have already happened:
// 住民税 is not deducted at all in your first year and then starts in June at a
// rate set by last year's income, and 社会保険 is re-graded every September. Each
// quietly takes a few thousand yen a month off every future payslip, and the
// only place it shows is a line you have no reason to compare month to month.
//
// The annual figure is the point. A ¥18,500 line reads as small; ¥222,000 a
// year does not.
function StepsPanel({ steps }) {
  return (
    <section className="card space-y-2.5 p-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-gray-100">
        Deductions that changed rate
      </h2>
      <div className="space-y-2">
        {steps.map((step) => (
          <div
            key={`${step.ja}-${step.period}`}
            className="rounded-xl bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300"
          >
            <p className="font-semibold">
              {lineName(step)}
              <span className="font-normal text-amber-700/80 dark:text-amber-400/70">
                {' '}
                — from {step.period}
              </span>
            </p>
            <p className="mt-0.5 tabular-nums">
              {formatJPY(step.from)} → {formatJPY(step.to)}{' '}
              <span className="font-semibold">
                ({step.change > 0 ? '+' : '−'}
                {formatJPY(Math.abs(step.change))}/month)
              </span>
            </p>
            <p className="mt-0.5 text-[11px] text-amber-700/80 dark:text-amber-400/70">
              {step.change > 0 ? 'Costs' : 'Saves'} about{' '}
              {formatJPY(Math.abs(step.annualImpact))} across a year.
              {step.provisional && ' Seen once so far — next month will confirm it.'}
            </p>
          </div>
        ))}
      </div>
    </section>
  )
}

function MonthSheet({ period, slips, row, onClose }) {
  const here = slips.filter((s) => s.period === period)

  return (
    <BottomSheet onClose={onClose} title={periodLabel(period)}>
      {here.length === 0 && (
        <p className="text-sm text-gray-500 dark:text-gray-400">No payslip saved for this month yet.</p>
      )}
      {here.map((slip) => (
        <SlipDetail key={slip.id} slip={slip} slips={slips} titled={here.length > 1 || slip.kind === 'bonus'} />
      ))}

      {row && row.sent > 0 && (
        <div className="rounded-xl border border-gray-200 p-3 text-xs dark:border-neutral-700">
          <p className="font-semibold text-gray-700 dark:text-gray-200">Sent to India</p>
          <p className="mt-1 text-gray-500 dark:text-gray-400">
            {yen(row.sent)} → {formatINR(Math.round(row.received))} over {row.transferCount}{' '}
            transfer{row.transferCount === 1 ? '' : 's'}
            {row.rate && <> at ₹{row.rate.toFixed(3)} per ¥1</>}
          </p>
          {Number.isFinite(row.left) && (
            <p className="mt-1.5 border-t border-gray-200 pt-1.5 text-gray-500 dark:border-white/5 dark:text-gray-400">
              Spent here {yen(row.spent)} · left over{' '}
              <span
                className={
                  row.left >= 0
                    ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                    : 'font-semibold text-rose-500 dark:text-rose-400'
                }
              >
                {yen(row.left)}
              </span>
            </p>
          )}
        </div>
      )}
    </BottomSheet>
  )
}

// One slip in full: every line, what the government took, and why take-home
// is different from the slip before (a bonus is compared with the bonus
// before, never with a salary month).
function SlipDetail({ slip, slips, titled }) {
  const figures = slipFigures(slip)
  const previous = previousSlip(slips, slip)
  const why = useMemo(() => whyChanged(slip, previous), [slip, previous])
  const bonus = slip.kind === 'bonus'

  return (
    <div className="space-y-3">
      {titled && (
        <p className="text-xs font-bold uppercase tracking-wide text-indigo-500 dark:text-indigo-300">
          {bonus ? 'Bonus slip' : 'Salary slip'}
        </p>
      )}
      <LineTable title="Pay" lines={slipLines(slip, 'payments')} />
      <LineTable title="Deductions" lines={slipLines(slip, 'deductions')} negative />
      <div className="grid grid-cols-3 gap-2">
        <Stat label="Earned" value={yen(figures.gross)} />
        <Stat label="To the government" value={yen(figures.government)} sub={`tax ${yen(figures.tax)}`} bad />
        <Stat label="Take-home" value={yen(figures.net)} good />
      </div>

      {why && why.items.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">
            {Number.isFinite(why.netChange) && why.netChange !== 0
              ? `Take-home ${why.netChange > 0 ? 'up' : 'down'} ${yen(Math.abs(why.netChange))} from ${periodLabel(previous.period)}. Why:`
              : `What changed from ${periodLabel(previous.period)}:`}
          </p>
          {why.items.slice(0, 10).map((c) => (
            <div key={`${c.side}-${c.ja}`} className="flex items-center gap-2 text-xs">
              <span className="min-w-0 flex-1 truncate text-gray-600 dark:text-gray-300">
                {lineName(c)}
                {c.isNew && <span className="text-indigo-400"> new</span>}
                {c.stopped && <span className="text-gray-400"> stopped</span>}
              </span>
              <span className="shrink-0 text-[10px] tabular-nums text-gray-400">
                {yen(c.before)} → {yen(c.now)}
              </span>
              <span
                className={`w-20 shrink-0 text-right font-semibold tabular-nums ${
                  c.effect > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500 dark:text-rose-400'
                }`}
              >
                {signed(c.effect)}
              </span>
            </div>
          ))}
          <p className="text-[10px] text-gray-400">
            The last figure is what each change did to your take-home: more pay is +, a bigger deduction is −.
          </p>
        </div>
      )}
    </div>
  )
}

function LineTable({ title, lines = [], negative }) {
  if (lines.length === 0) return null
  const total = lines.reduce((s, l) => s + (l.amount || 0), 0)
  return (
    <div className="space-y-1">
      <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{title}</p>
      {lines.map((l, i) => (
        <div key={`${l.ja}-${i}`} className="flex items-baseline gap-2 text-xs">
          <span className="min-w-0 flex-1">
            <span className="text-gray-700 dark:text-gray-200">{lineName(l)}</span>
          </span>
          <span
            className={`shrink-0 tabular-nums font-medium ${
              negative ? 'text-red-500 dark:text-red-400' : 'text-gray-900 dark:text-gray-100'
            }`}
          >
            {negative ? '−' : ''}
            {yen(l.amount)}
          </span>
        </div>
      ))}
      <div className="flex items-baseline gap-2 border-t border-gray-200 pt-1 text-xs dark:border-white/5">
        <span className="min-w-0 flex-1 text-gray-500 dark:text-gray-400">Total</span>
        <span className="shrink-0 font-bold tabular-nums text-gray-900 dark:text-gray-100">
          {negative ? '−' : ''}
          {yen(total)}
        </span>
      </div>
    </div>
  )
}

// ---- Review before anything is saved ---------------------------------------

// Line names still in Japanese. Gemini is asked only when you tap, every time,
// after you have seen exactly what would be sent: the names and the
// instructions. No amounts, no dates, nothing else from the slip.
const NAME_SIDES = ['payments', 'deductions', 'attendance']
function LineNamesAsk({ slip, onEdit }) {
  const { toast } = useToast()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const missing = [...new Set(NAME_SIDES.flatMap((side) => (slip[side] || []).filter((l) => hasJapanese(l.en) && hasJapanese(l.ja)).map((l) => l.ja.trim())))]
  if (missing.length === 0 || !hasApiKey()) return null
  const send = async () => {
    setBusy(true)
    try {
      const english = await toEnglish(missing)
      onEdit((s) => {
        for (const side of NAME_SIDES) for (const l of s[side] || []) if (hasJapanese(l.en) && english.get(l.ja?.trim())) l.en = english.get(l.ja.trim())
        return s
      })
      setOpen(false)
    } catch {
      toast('Gemini could not be reached. The names stay as they are.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-2 rounded-xl border border-gray-200 p-3 dark:border-white/10">
      <p className="text-[11px] text-gray-600 dark:text-gray-300">
        {missing.length} line name{missing.length === 1 ? ' is' : 's are'} still in Japanese. You can rename {missing.length === 1 ? 'it' : 'them'} by hand below.
      </p>
      {!open && (
        <button type="button" onClick={() => setOpen(true)} className="min-h-10 text-xs font-semibold text-indigo-700 dark:text-indigo-300">
          Ask Gemini for English names… (see what is sent first)
        </button>
      )}
      {open && (
        <>
          <p className="text-[11px] font-semibold text-gray-700 dark:text-gray-200">Exactly what goes to Gemini</p>
          <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-gray-100 p-2 text-[10px] text-gray-800 dark:bg-neutral-800 dark:text-gray-200">{`${ENGLISH_PROMPT}\n\n${JSON.stringify(missing)}`}</pre>
          <div className="flex gap-2">
            <button type="button" onClick={() => setOpen(false)} className="btn-ghost min-h-11 flex-1 text-sm">
              No, keep Japanese
            </button>
            <button type="button" onClick={send} disabled={busy} className="btn-primary min-h-11 flex-1 text-sm disabled:opacity-50">
              {busy ? 'Sending…' : 'Send to Gemini'}
            </button>
          </div>
        </>
      )}
    </div>
  )
}

function ReviewSheet({ draft, accounts, account, onAccount, linked, onEdit, onSave, onUpload, onClose }) {
  const { slip, problems, source } = draft
  const title = source === 'manual' ? 'Enter your payslip' : 'Check the figures'
  const note = {
    local: '✓ Read from your PDF on this device — nothing was uploaded anywhere.',
    ai: 'Read by Gemini and put into English. Check every figure against your slip before saving.',
    manual: 'Copy the figures across from your slip: each item and its amount.',
  }[source]

  const setLine = (side, i, field, value) =>
    onEdit((s) => {
      // An emptied field stays empty rather than snapping back to 0, and the
      // text is kept as typed, so "-" or "1." can be on the way to a number.
      if (field === 'amount') {
        s[side][i].amount = typedAmount(value)
        s[side][i].text = value
      } else {
        s[side][i][field] = value
      }
      return s
    })

  const addLine = (side) =>
    onEdit((s) => {
      s[side].push({ ja: '', en: '', amount: null })
      return s
    })

  const removeLine = (side, i) =>
    onEdit((s) => {
      s[side].splice(i, 1)
      return s
    })

  const setTotal = (key, value) =>
    onEdit((s) => {
      s.totals = { ...s.totals, [key]: typedAmount(value) }
      s.typed = { ...s.typed, [key]: value }
      return s
    })
  const totalText = (key) => slip.typed?.[key] ?? slip.totals[key] ?? ''

  return (
    <BottomSheet onClose={onClose} title={title}>
      <p
        className={`text-[11px] ${
          source === 'local'
            ? 'font-medium text-emerald-600 dark:text-emerald-400'
            : 'text-gray-500 dark:text-gray-400'
        }`}
      >
        {note}
      </p>
      <LineNamesAsk slip={slip} onEdit={onEdit} />

      {problems.length > 0 && (
        <div className="space-y-1 rounded-xl bg-amber-500/10 p-3">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400">
            <TriangleAlert size={13} aria-hidden="true" /> The slip does not add up
          </p>
          {problems.map((p) => (
            <p key={p} className="text-[11px] text-amber-700/90 dark:text-amber-400/90">
              {p}
            </p>
          ))}
          <p className="text-[10px] text-amber-700/70 dark:text-amber-400/70">
            You can still save it — but a figure is probably wrong.
          </p>
        </div>
      )}

      {/* A bonus is its own slip: it never replaces the month's salary. */}
      <div className="grid grid-cols-2 gap-2" role="group" aria-label="Slip type">
        {[
          ['salary', 'Salary'],
          ['bonus', 'Bonus'],
        ].map(([kind, label]) => (
          <button
            key={kind}
            type="button"
            aria-pressed={slipKind(slip) === kind}
            onClick={() => onEdit((s) => ({ ...s, kind }))}
            className={`min-h-11 rounded-xl border text-xs font-medium ${
              slipKind(slip) === kind
                ? 'border-indigo-600 bg-indigo-600 text-white'
                : 'border-gray-300/60 bg-white text-gray-600 dark:border-transparent dark:bg-neutral-800 dark:text-gray-300'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <label className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
        Pay month
        <input
          type="month"
          value={slip.period}
          onChange={(e) => onEdit((s) => ({ ...s, period: e.target.value }))}
          className="input"
        />
      </label>

      <EditableLines
        title="Pay"
        lines={slip.payments}
        onChange={(i, f, v) => setLine('payments', i, f, v)}
        onAdd={() => addLine('payments')}
        onRemove={(i) => removeLine('payments', i)}
      />
      <EditableLines
        title="Deductions"
        lines={slip.deductions}
        onChange={(i, f, v) => setLine('deductions', i, f, v)}
        onAdd={() => addLine('deductions')}
        onRemove={(i) => removeLine('deductions', i)}
      />

      <div className="grid grid-cols-2 gap-2">
        <label className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
          Earned (gross)
          <input
            type="text"
            inputMode="decimal"
            placeholder="0"
            value={totalText('gross')}
            onChange={(e) => setTotal('gross', e.target.value)}
            className="input tabular-nums"
          />
        </label>
        <label className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
          Take-home (net)
          <input
            type="text"
            inputMode="decimal"
            placeholder="0"
            value={totalText('net')}
            onChange={(e) => setTotal('net', e.target.value)}
            className="input tabular-nums"
          />
        </label>
      </div>
      <p className="text-[10px] text-gray-400 dark:text-gray-500">
        Net is the figure your balances follow — it is what actually reached the bank.
      </p>

      {accounts.length > 0 && (
        <label className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
          Paid into
          <select value={account} onChange={(e) => onAccount(e.target.value)} className="input">
            {account && !accounts.some((a) => a.label === account) && (
              <option value={account}>{account}</option>
            )}
            {accounts.map((a) => (
              <option key={a.id ?? a.label} value={a.label}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
      )}
      {linked && !linked.payslip && (
        <p className="text-[11px] text-gray-500 dark:text-gray-400">
          Joins the {slipKind(slip) === 'bonus' ? 'bonus' : 'salary'} you logged on{' '}
          {toDate(linked.date)?.toLocaleDateString()} — nothing is added twice.
        </p>
      )}

      <button type="button" onClick={onSave} className="btn-primary min-h-12 w-full text-sm">
        {`Save ${slip.period ? periodLabel(slip.period) : 'payslip'}${slipKind(slip) === 'bonus' ? ' bonus' : ''}`}
      </button>

      {/* Typing a slip out by hand when the PDF would have read itself in a
          second is worth one line to prevent. */}
      {source === 'manual' && onUpload && (
        <button
          type="button"
          onClick={onUpload}
          className="min-h-11 w-full text-xs font-medium text-indigo-600 dark:text-indigo-400"
        >
          ↑ Upload the PDF instead — it fills this in for you
        </button>
      )}
    </BottomSheet>
  )
}

function EditableLines({ title, lines = [], onChange, onAdd, onRemove }) {
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">{title}</p>
      {lines.map((l, i) => (
        <div key={i} className="flex items-start gap-1.5">
          <span className="min-w-0 flex-1">
            <input
              type="text"
              value={l.en ?? ''}
              placeholder="Item"
              aria-label="Item"
              onChange={(e) => onChange(i, 'en', e.target.value)}
              className="input"
            />
          </span>
          <input
            type="text"
            inputMode="decimal"
            placeholder="0"
            value={l.text ?? l.amount ?? ''}
            onChange={(e) => onChange(i, 'amount', e.target.value)}
            className="input w-24 shrink-0 tabular-nums"
          />
          <button
            type="button"
            onClick={() => onRemove(i)}
            aria-label={`Remove ${l.en || 'line'}`}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-gray-400 transition-transform active:scale-90 hover:text-red-500 touch-manipulation"
          >
            <Trash2 size={13} />
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={onAdd}
        className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-gray-300 text-xs font-medium text-gray-500 hover:border-indigo-400 hover:text-indigo-600 dark:border-neutral-700 dark:text-gray-400"
      >
        <Pencil size={12} aria-hidden="true" /> Add a line
      </button>
    </div>
  )
}
