import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, FileUp, Loader2, Pencil } from 'lucide-react'
import { useCollection } from '../hooks/useCollection'
import { useSettings } from '../hooks/useSettings'
import { CATEGORIES } from '../lib/constants'
import { formatJPY } from '../lib/format'
import { readBankFile } from '../lib/bank/bankCsv'
import { ASK_DAYS, KINDS, addsUp, aliasKey, appEntries, balancePreview, daysApart, decisionFor, planBankImport, totalsAdded } from '../lib/bank/bankPlan'
import BottomSheet from '../components/ui/BottomSheet'

// Bank file import: PREVIEW ONLY. The file is read on this device, compared
// with what the app holds, and shown. Nothing on this page writes anything:
// there is no save call in this file at all. Choices live in memory and are
// gone when you leave.
const SAVING_ENABLED = false
const NO_ALIASES = {}

const TABS = [
  ['ask', 'Need your answer'],
  ['sure', 'Sure matches'],
  ['new', 'New'],
  ['imported', 'Already imported'],
  ['before', 'Before start'],
  ['onlyInApp', 'Only in app'],
  ['unexplained', 'Unexplained'],
]

const WHY = {
  several: 'Several entries could be this one.',
  shared: 'Another bank row could match the same entry.',
  date: `Same amount, but the dates are 4 to ${ASK_DAYS} days apart.`,
  name: 'Same amount, but the name is not clearly the same.',
}

const signedYen = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${formatJPY(Math.abs(n))}`
const chip = (on) =>
  `min-h-10 shrink-0 rounded-full px-3.5 text-xs font-semibold touch-manipulation ${
    on ? 'bg-indigo-600 text-white dark:bg-indigo-500' : 'border border-gray-300/60 bg-gray-100 text-gray-700 dark:border-transparent dark:bg-neutral-800 dark:text-gray-300'
  }`
const action = (on) =>
  `min-h-10 rounded-xl px-3 text-xs font-semibold ${on ? 'bg-indigo-600 text-white dark:bg-indigo-500' : 'bg-gray-200 text-gray-800 dark:bg-neutral-800 dark:text-gray-200'} disabled:opacity-40`

export default function BankImport() {
  const { settings } = useSettings()
  const sources = {
    expenses: useCollection('expenses'),
    income: useCollection('income'),
    transfers: useCollection('transfers'),
    recharges: useCollection('pasmoRecharges'),
    officeItems: useCollection('officeReimbursements'),
    passes: useCollection('commutePasses'),
    withdrawals: useCollection('withdrawals'),
    accountEntries: useCollection('accountEntries'),
  }
  const keys = Object.keys(sources)
  const data = useMemo(
    () => Object.fromEntries(keys.map((k) => [k, sources[k].data])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    keys.map((k) => sources[k].data)
  )
  const loading = keys.some((k) => sources[k].loading)
  const accounts = useMemo(() => settings?.accounts || [], [settings?.accounts])
  const banks = accounts.filter((a) => (a.country || 'JP') === 'JP')

  const fileRef = useRef(null)
  const [label, setLabel] = useState('')
  const [picked, setPicked] = useState(null) // { name, bytes }
  const [file, setFile] = useState(null) // readBankFile result
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [choices, setChoices] = useState({})
  const [fixes, setFixes] = useState({})
  const [aliases, setAliases] = useState(null)
  const [tab, setTab] = useState('ask')
  const [selected, setSelected] = useState(() => new Set())
  const [picking, setPicking] = useState(null) // { item, mode }

  const account = banks.find((a) => a.label === label) || banks.find((a) => /mufj|mufg/i.test(a.label)) || banks[0] || null
  const names = aliases ?? settings?.bankAliases ?? NO_ALIASES

  // Read again when the account changes: a row's fingerprint includes it.
  useEffect(() => {
    if (!picked || !account) return undefined
    let live = true
    setBusy(true)
    readBankFile(picked.bytes, account.label).then(
      (result) => {
        if (!live) return
        setFile(result)
        setError(null)
        setChoices({})
        setFixes({})
        setSelected(new Set())
        setBusy(false)
      },
      (err) => {
        if (!live) return
        setFile(null)
        setError(err)
        setBusy(false)
      }
    )
    return () => {
      live = false
    }
  }, [picked, account?.label]) // eslint-disable-line react-hooks/exhaustive-deps

  const pick = async (e) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (f) setPicked({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })
  }

  // Rows imported before carry their fingerprint on the record they made.
  const imported = useMemo(() => new Set(Object.values(data).flatMap((list) => list.flatMap((r) => [r.bank?.fp, ...(r.bank?.fps || [])]).filter(Boolean))), [data])
  const plan = useMemo(
    () => (file && account ? planBankImport({ rows: file.rows, account, data, accounts, aliases: names, imported }) : null),
    [file, account, data, accounts, names, imported]
  )
  const entries = useMemo(() => (account ? appEntries(account, data, accounts) : []), [account, data, accounts])
  const check = plan ? balancePreview(plan, { data, accounts, choices, fixes }) : null
  const added = plan ? totalsAdded(plan, choices) : null

  const choose = (item, decision) => setChoices((c) => ({ ...c, [item.id]: decision }))
  const answer = (item, option) => {
    // "Is カードC1 an ATM withdrawal?" is asked once: the answer covers every such row.
    const same = item.ask === 'cardC1' ? plan.items.filter((i) => i.ask === 'cardC1' && i.group === 'ask') : [item]
    setChoices((c) => ({ ...c, ...Object.fromEntries(same.map((i) => [i.id, { action: 'add', answer: option }])) }))
  }
  const usedKeys = (except) =>
    new Set(plan.items.filter((i) => i.id !== except.id).flatMap((i) => {
      const d = decisionFor(i, choices)
      return d?.action === 'merge' ? d.keys : []
    }))

  const inTab = (key) => (key === 'onlyInApp' || key === 'unexplained' ? plan[key] : plan.items.filter((i) => i.group === key))
  const waiting = plan ? plan.items.filter((i) => i.group === 'ask' && !decisionFor(i, choices)).length : 0

  return (
    <div className="space-y-5 pb-28 lg:pb-12">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-white">Bank file</h1>
        <p className="text-xs text-gray-400">Compare your bank’s CSV with what you logged. Read on this phone only; the file is sent nowhere.</p>
      </div>

      <p className="flex gap-2 rounded-xl bg-amber-500/10 px-3 py-2.5 text-xs text-amber-800 dark:text-amber-300">
        <AlertTriangle size={15} className="mt-0.5 shrink-0" /> Preview only. Nothing on this page is saved, changed or deleted. Your choices are forgotten when you leave.
      </p>

      <div className="card space-y-3 p-4">
        <label className="block space-y-1 text-xs text-gray-500 dark:text-gray-400">
          Account this file is from
          <select value={account?.label || ''} onChange={(e) => setLabel(e.target.value)} className="input">
            {banks.map((a) => (
              <option key={a.label} value={a.label}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        <input ref={fileRef} type="file" accept=".csv,text/csv" onChange={pick} aria-label="Bank CSV file" className="hidden" />
        <button type="button" onClick={() => fileRef.current?.click()} disabled={!account || busy || loading} className="btn-primary flex w-full items-center justify-center gap-2 py-3 text-sm disabled:opacity-50">
          {busy ? <Loader2 size={15} className="animate-spin" /> : <FileUp size={15} />} {picked ? 'Choose another file' : 'Choose the bank CSV'}
        </button>
        {!account && <p className="text-xs text-amber-800 dark:text-amber-300">Add your bank account in Settings first.</p>}
        {file && (
          <p className="text-[11px] text-gray-500 dark:text-gray-400">
            {picked.name} · {file.encoding} · {file.rows.length} rows · {file.from} to {file.to} · every balance adds up
          </p>
        )}
      </div>

      {error && (
        <div role="alert" className="card space-y-2 border border-red-500/40 p-4">
          <p className="text-sm font-semibold text-red-600 dark:text-red-400">This file was not read. Nothing was imported.</p>
          <p className="text-xs text-gray-700 dark:text-gray-200">{error.message}</p>
          {error.row && (
            <p className="break-all rounded-lg bg-gray-100 p-2 font-mono text-[11px] text-gray-800 dark:bg-neutral-800 dark:text-gray-200">
              {error.row.date} · {error.row.typeRaw} · {error.row.descRaw} · out {error.row.out} · in {error.row.in} · balance {error.row.balance}
            </p>
          )}
        </div>
      )}

      {plan && (
        <>
          <dl aria-label="Summary" className="grid grid-cols-3 gap-2 text-center">
            {[
              ['Rows', plan.summary.rows],
              ['Sure matches', plan.summary.sure],
              ['Need your answer', plan.summary.ask],
              ['New', plan.summary.new],
              ['Already imported', plan.summary.imported],
              ['Only in app', plan.summary.onlyInApp],
            ].map(([name, n]) => (
              <div key={name} className="card px-2 py-2">
                <dt className="text-[10px] text-gray-500 dark:text-gray-400">{name}</dt>
                <dd className="text-base font-semibold text-gray-900 dark:text-white">{n}</dd>
              </div>
            ))}
          </dl>

          <Balance check={check} added={added} />

          <div role="group" aria-label="Groups" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {TABS.map(([key, name]) => (
              <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)} className={chip(tab === key)}>
                {name} ({inTab(key).length})
              </button>
            ))}
          </div>

          {tab === 'sure' && plan.summary.sure > 0 && (
            <button type="button" onClick={() => setChoices((c) => Object.fromEntries(Object.entries(c).filter(([id]) => plan.items.find((i) => i.id === id)?.group !== 'sure')))} className="btn-ghost min-h-11 w-full text-sm">
              Accept all sure matches
            </button>
          )}
          {tab === 'new' && plan.summary.new > 0 && (
            <div className="space-y-2">
              <button type="button" onClick={() => setChoices((c) => ({ ...c, ...Object.fromEntries(inTab('new').map((i) => [i.id, { action: 'add', category: c[i.id]?.category ?? i.category }])) }))} className="btn-ghost min-h-11 w-full text-sm">
                Add all new
              </button>
              {selected.size > 0 && (
                <label className="flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
                  Category for {selected.size} selected
                  <select
                    value=""
                    onChange={(e) => {
                      const category = e.target.value
                      setChoices((c) => ({ ...c, ...Object.fromEntries([...selected].map((id) => [id, { action: 'add', category }])) }))
                      setSelected(new Set())
                    }}
                    className="input w-auto"
                  >
                    <option value="">Choose</option>
                    {CATEGORIES.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          )}

          {tab === 'before' && <p className="text-xs text-gray-500 dark:text-gray-400">Dated before this account’s starting balance ({plan.cutoffDay}), which the app’s balance ignores. Set to Skip.</p>}
          {tab === 'onlyInApp' && <p className="text-xs text-gray-500 dark:text-gray-400">Logged from this account inside the file’s dates, but not in the bank file. Shown for you to check. The import never deletes them.</p>}
          {tab === 'unexplained' && (
            <p className="text-xs text-gray-500 dark:text-gray-400">
              “Unexplained” records were made by Reconcile to stand in for missing money. New bank rows may be that same money, which would count it twice. Reduce or remove each one by hand.
            </p>
          )}
          {inTab(tab).length === 0 && <p className="card p-4 text-xs text-gray-500 dark:text-gray-400">Nothing in this group.</p>}

          {tab === 'onlyInApp' && plan.onlyInApp.map((e) => <EntryRow key={e.key} entry={e} />)}
          {tab === 'unexplained' &&
            plan.unexplained.map((u) => <Unexplained key={u.entry.key} item={u} fix={fixes[u.entry.key]} onFix={(fix) => setFixes((f) => ({ ...f, [u.entry.key]: fix }))} />)}
          {!['onlyInApp', 'unexplained'].includes(tab) &&
            inTab(tab).map((item) => (
              <ItemCard
                key={item.id}
                item={item}
                decision={decisionFor(item, choices)}
                entries={entries}
                locked={item.group === 'imported' || item.group === 'none'}
                selected={selected.has(item.id)}
                onSelect={(on) =>
                  setSelected((s) => {
                    const next = new Set(s)
                    if (on) next.add(item.id)
                    else next.delete(item.id)
                    return next
                  })
                }
                onChoose={(d) => choose(item, d)}
                onAnswer={(option) => answer(item, option)}
                onPick={(mode) => setPicking({ item, mode })}
                onRename={(name) => setAliases({ ...names, [aliasKey(item.row.name)]: name })}
              />
            ))}

          <div className="fixed inset-x-0 bottom-0 z-30 border-t border-gray-200 bg-white/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur dark:border-white/10 dark:bg-neutral-950/95 lg:static lg:rounded-2xl lg:border">
            <p className="mb-2 text-center text-[11px] text-gray-600 dark:text-gray-300">
              {waiting > 0 ? `${waiting} row${waiting === 1 ? '' : 's'} still need your answer. ` : ''}Preview only: saving is switched off until you have checked these counts.
            </p>
            <button type="button" disabled={!SAVING_ENABLED} className="btn-primary w-full py-3 text-sm disabled:opacity-40">
              Save import
            </button>
          </div>
        </>
      )}

      {picking && (
        <MatchPicker
          item={picking.item}
          mode={picking.mode}
          entries={entries}
          used={usedKeys(picking.item)}
          onClose={() => setPicking(null)}
          onDone={(decision) => {
            choose(picking.item, decision)
            setPicking(null)
          }}
        />
      )}
    </div>
  )
}

function Balance({ check, added }) {
  if (!check) return null
  return (
    <section aria-label="Balance check" className="card space-y-1.5 p-4">
      <h2 className="flex items-center gap-1.5 text-sm font-semibold text-gray-900 dark:text-white">
        {check.matches ? <CheckCircle2 size={15} className="text-emerald-500" /> : <AlertTriangle size={15} className="text-amber-500" />}
        {check.matches ? 'Would match your bank' : `Would differ from your bank by ${formatJPY(Math.abs(check.difference))}`}
      </h2>
      <p className="text-xs text-gray-600 dark:text-gray-300">
        Bank’s final balance {formatJPY(check.bank)}. The app shows {formatJPY(check.appNow)} now and would show {formatJPY(check.after)} after this import
        {check.matches ? '.' : ` (${check.difference > 0 ? 'the app would be lower' : 'the app would be higher'}).`}
      </p>
      {check.causes.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-gray-600 dark:text-gray-300">
          {check.causes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      )}
      <p className="text-[11px] text-gray-500 dark:text-gray-400">
        New rows would add {formatJPY(added.spending)} of spending and {formatJPY(added.income)} of income. No adjustment is ever added to make the balance fit.
      </p>
    </section>
  )
}

function EntryRow({ entry, differs = {} }) {
  const mark = (on) => (on ? 'rounded bg-amber-500/25 px-1' : '')
  return (
    <div className="rounded-xl border border-gray-200 px-3 py-2 dark:border-white/10">
      <p className="text-[10px] uppercase tracking-wide text-gray-500 dark:text-gray-400">In the app{entry.noAccount ? ' · no account set' : ''}</p>
      <p className="text-xs text-gray-900 dark:text-gray-100">
        <span className={mark(differs.date)}>{entry.day}</span> · <span className={mark(differs.name)}>{entry.label}</span>
        {entry.category ? ` · ${entry.category}` : ''}
      </p>
      <p className={`text-xs font-semibold ${mark(differs.amount)}`}>{signedYen(entry.amount)}</p>
    </div>
  )
}

function ItemCard({ item, decision, entries, locked, selected, onSelect, onChoose, onAnswer, onPick, onRename }) {
  const { row } = item
  const [renaming, setRenaming] = useState(false)
  const [name, setName] = useState(item.name)
  const kind = KINDS[item.kind]
  const shown = decision?.action === 'merge' ? decision.keys.map((k) => entries.find((e) => e.key === k)).filter(Boolean) : item.candidates.slice(0, 3)
  const one = item.candidates.length === 1 ? item.candidates[0] : null
  const is = (a) => decision?.action === a
  const buyable = item.kind === 'purchase' || item.kind === 'bill'

  return (
    <article aria-label={`${row.date} ${item.name} ${signedYen(row.signed)}`} className="card space-y-2 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[10px] uppercase tracking-wide text-gray-500 dark:text-gray-400">
            Bank · {row.date} · {kind.label}
            {row.ref ? ` · ref ${row.ref}` : ''}
          </p>
          {renaming ? (
            <form
              className="flex gap-1"
              onSubmit={(e) => {
                e.preventDefault()
                if (name.trim()) onRename(name.trim())
                setRenaming(false)
              }}
            >
              <input value={name} onChange={(e) => setName(e.target.value)} aria-label="Real name" autoFocus className="input py-1 text-sm" />
              <button type="submit" className={action(true)}>
                OK
              </button>
            </form>
          ) : (
            <p className="flex items-center gap-1 text-sm font-medium text-gray-900 dark:text-white">
              {item.name || row.typeRaw}
              {item.name && !locked && (
                <button type="button" onClick={() => setRenaming(true)} aria-label={`Rename ${item.name}`} className="flex h-8 w-8 items-center justify-center text-gray-500">
                  <Pencil size={12} />
                </button>
              )}
            </p>
          )}
          <p className="break-all text-[11px] text-gray-500 dark:text-gray-400">
            Bank text: {row.typeRaw} {row.descRaw}
          </p>
        </div>
        <p className={`shrink-0 text-sm font-semibold ${row.signed > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-gray-900 dark:text-white'}`}>{signedYen(row.signed)}</p>
      </div>

      {shown.map((e) => (
        <EntryRow key={e.key} entry={e} differs={{ date: e.day !== row.date, amount: e.amount !== row.signed, name: item.result === 'possible' && item.why === 'name' }} />
      ))}
      {item.result === 'possible' && <p className="text-[11px] text-amber-800 dark:text-amber-300">{WHY[item.why]}</p>}
      {item.result === 'amountDiffers' && <p className="text-[11px] text-amber-800 dark:text-amber-300">Looks like the same thing, but the amount is different. It is never merged unless you say so.</p>}
      {item.refunds && <p className="text-[11px] text-gray-600 dark:text-gray-300">Refund of the {formatJPY(item.refunds.amount)} purchase with the same reference. It lowers that spending; it is not income.</p>}
      {item.question && <p className="text-xs text-gray-800 dark:text-gray-200">{item.question.text}</p>}
      {item.group === 'imported' && <p className="text-[11px] text-gray-500 dark:text-gray-400">Imported before. Nothing to do.</p>}
      {item.group === 'none' && <p className="text-[11px] text-gray-500 dark:text-gray-400">Moves no money. No entry is made.</p>}

      {!locked && (
        <>
          {item.question && (
            <div className="flex flex-wrap gap-1.5">
              {item.question.options.map((option) =>
                option === 'Link to a payslip' || option === 'Part of a payslip' ? (
                  <button key={option} type="button" aria-pressed={is('payslip')} onClick={() => onPick('payslip')} className={action(is('payslip'))}>
                    {option}
                  </button>
                ) : option === 'Pick the purchase' ? (
                  <button key={option} type="button" aria-pressed={is('refund')} onClick={() => onPick('refund')} className={action(is('refund'))}>
                    {option}
                  </button>
                ) : (
                  <button key={option} type="button" aria-pressed={is('add') && decision.answer === option} onClick={() => onAnswer(option)} className={action(is('add') && decision.answer === option)}>
                    {option}
                  </button>
                )
              )}
            </div>
          )}
          <div className="flex flex-wrap gap-1.5">
            <button type="button" aria-pressed={is('merge')} disabled={!one && !is('merge')} onClick={() => (one ? onChoose({ action: 'merge', keys: [one.key] }) : onPick('match'))} className={action(is('merge'))}>
              Merge
            </button>
            {!item.question && (
              <button type="button" aria-pressed={is('add')} onClick={() => onChoose({ action: 'add', category: item.category })} className={action(is('add'))}>
                Add new
              </button>
            )}
            <button type="button" aria-pressed={is('skip')} onClick={() => onChoose({ action: 'skip' })} className={action(is('skip'))}>
              Skip
            </button>
            <button type="button" onClick={() => onPick('match')} className={action(false)}>
              Choose another match
            </button>
          </div>
          {is('add') && !item.question && kind.adds && <p className="text-[11px] text-gray-500 dark:text-gray-400">Adds: {kind.adds}.</p>}
          {is('add') && buyable && (
            <div className="flex items-center gap-2">
              <input type="checkbox" checked={selected} onChange={(e) => onSelect(e.target.checked)} aria-label={`Select ${item.name}`} className="h-4 w-4 accent-indigo-600" />
              <select value={decision.category || ''} onChange={(e) => onChoose({ ...decision, category: e.target.value || null })} aria-label={`Category for ${item.name}`} className="input w-auto py-1 text-xs">
                <option value="">No category yet</option>
                {CATEGORIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
              {item.category && decision.category === item.category && <span className="text-[11px] text-gray-500 dark:text-gray-400">suggested from your past entries</span>}
            </div>
          )}
          {!decision && <p className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">Waiting for your answer.</p>}
        </>
      )}
    </article>
  )
}

// Pick the app entry (or several that add up) a bank row belongs to; or the
// payslip a salary row is part of; or the purchase a refund is for.
function MatchPicker({ item, mode, entries, used, onClose, onDone }) {
  const { row } = item
  const [picked, setPicked] = useState([])
  const days = mode === 'match' ? 31 : mode === 'payslip' ? 62 : 366
  const list = entries
    .filter((e) => !e.unexplained && !used.has(e.key) && daysApart(e.day, row.date) <= days)
    .filter((e) => (mode === 'payslip' ? e.kind === 'income' && e.record.payslip : mode === 'refund' ? e.kind === 'expense' && e.day <= row.date : e.amount > 0 === row.signed > 0))
    .sort((a, b) => daysApart(a.day, row.date) - daysApart(b.day, row.date))
  const chosen = list.filter((e) => picked.includes(e.key))
  const total = chosen.reduce((s, e) => s + e.amount, 0)
  const single = mode !== 'match'
  const ok = single ? chosen.length === 1 : chosen.length === 1 || addsUp(item, chosen)
  const toggle = (key) => setPicked((p) => (single ? [key] : p.includes(key) ? p.filter((k) => k !== key) : [...p, key]))
  const title = { match: 'Choose the entry', payslip: 'Choose the payslip', refund: 'Choose the purchase' }[mode]

  return (
    <BottomSheet onClose={onClose} title={title}>
      <p className="text-xs text-gray-600 dark:text-gray-300">
        Bank row: {row.date} · {item.name || row.typeRaw} · {signedYen(row.signed)}
      </p>
      {list.length === 0 && <p className="text-xs text-gray-500 dark:text-gray-400">No entry in the app fits.</p>}
      <div className="space-y-1.5">
        {list.map((e) => (
          <label key={e.key} className="flex items-center gap-2 rounded-xl border border-gray-200 px-3 py-2 text-xs dark:border-white/10">
            <input type={single ? 'radio' : 'checkbox'} name="entry" checked={picked.includes(e.key)} onChange={() => toggle(e.key)} className="h-4 w-4 accent-indigo-600" />
            <span className="min-w-0 flex-1 text-gray-900 dark:text-gray-100">
              {e.day} · {e.label}
            </span>
            <span className="font-semibold">{signedYen(e.amount)}</span>
          </label>
        ))}
      </div>
      {mode === 'match' && chosen.length > 1 && (
        <p className={`text-xs ${ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-800 dark:text-amber-300'}`}>
          {chosen.length} entries add up to {signedYen(total)}. {ok ? 'That is the bank amount.' : `The bank row is ${signedYen(row.signed)}: they must add up exactly.`}
        </p>
      )}
      {mode === 'match' && chosen.length === 1 && total !== row.signed && <p className="text-xs text-amber-800 dark:text-amber-300">The amounts differ. If you merge, the bank’s amount is used and yours is kept in the history.</p>}
      {mode === 'payslip' && <p className="text-[11px] text-gray-500 dark:text-gray-400">Several bank rows can be linked to the same payslip, for pay that arrived in parts.</p>}
      <button
        type="button"
        disabled={!ok}
        onClick={() => onDone(mode === 'match' ? { action: 'merge', keys: picked } : { action: mode, key: picked[0], keys: [] })}
        className="btn-primary w-full py-3 text-sm disabled:opacity-40"
      >
        {mode === 'match' ? 'Merge with this' : 'Link'}
      </button>
    </BottomSheet>
  )
}

function Unexplained({ item, fix, onFix }) {
  const { entry, explains, exact } = item
  const [by, setBy] = useState('')
  return (
    <article aria-label={`Unexplained ${entry.day}`} className="card space-y-2 p-3">
      <EntryRow entry={entry} />
      {explains.length === 0 ? (
        <p className="text-[11px] text-gray-500 dark:text-gray-400">No new bank row in this file looks like the money it stands for.</p>
      ) : (
        <>
          <p className="text-[11px] text-gray-600 dark:text-gray-300">
            {exact.length > 0 ? `${exact.length} new bank row${exact.length === 1 ? ' has' : 's have'} exactly this amount. ` : ''}New bank rows that may be this money ({explains.length}):
          </p>
          <ul className="max-h-40 space-y-0.5 overflow-auto text-[11px] text-gray-700 dark:text-gray-200">
            {explains.slice(0, 30).map((i) => (
              <li key={i.id} className={i.row.signed === entry.amount ? 'font-semibold' : ''}>
                {i.row.date} · {i.name || i.row.typeRaw} · {signedYen(i.row.signed)}
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" aria-pressed={!fix} onClick={() => onFix(undefined)} className={action(!fix)}>
          Keep
        </button>
        <button type="button" aria-pressed={fix?.action === 'remove'} onClick={() => onFix({ action: 'remove' })} className={action(fix?.action === 'remove')}>
          Remove
        </button>
        <input value={by} onChange={(e) => setBy(e.target.value)} inputMode="numeric" placeholder="Yen" aria-label="Reduce by" className="input w-24 py-1 text-xs" />
        <button type="button" aria-pressed={fix?.action === 'reduce'} disabled={!(Number(by) > 0)} onClick={() => onFix({ action: 'reduce', by: Number(by) })} className={action(fix?.action === 'reduce')}>
          Reduce by this
        </button>
      </div>
      <p className="text-[11px] text-gray-500 dark:text-gray-400">In preview this only changes the balance check above. When saving is on, it will be undoable.</p>
    </article>
  )
}
