import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { CheckCircle2, ChevronDown, ImagePlus, Loader2, Wallet } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import { useCollection } from '../hooks/useCollection'
import { useRecurring } from '../hooks/useRecurring'
import { useSettings } from '../hooks/useSettings'
import { useToday } from '../hooks/useToday'
import { aiEnabled, failureText, hasApiKey, isOnline, rateCheck, setAiEnabled } from '../lib/ai'
import { queueOps } from '../lib/firestore'
import { formatByCountry } from '../lib/format'
import { compressImage } from '../lib/imageCompress'
import { countryOfApp, readStatement } from '../lib/statementRead'
import { balanceFix, checkBalances, pointsCheck, pointsFix } from '../lib/balanceCheck'
import { cashOf, guessPlace, importPlaces, planImport, saveBatches } from '../lib/statementPlan'
import { recordStore } from '../lib/stores'
import GeminiKey from '../components/ai/GeminiKey'
import BalanceCheck, { PointsCheck } from '../components/import/BalanceCheck'
import ImportLine from '../components/import/ImportLine'
import Skeleton from '../components/ui/Skeleton'

// Screenshots of a bank or payment app's history → one list to check → saved.
//
// The pictures are read and dropped; nothing about them is kept. The list is
// worked out again on every change (see planImport), so what is already in the
// app is always judged against the live records, including the ones this page
// has just written.

const MAX_PICTURES = 10
// A statement PDF is sent as it is. Bigger than this, a screenshot is better.
const MAX_PDF_BYTES = 6_000_000
const UNDO_MS = 10_000
const CHOICES_KEY = 'vs_import_choices'

// Which account an app belongs to and what its red means, once you have said
// so: { mufg: { place, redMeans } }.
const loadChoices = () => {
  try {
    return JSON.parse(localStorage.getItem(CHOICES_KEY) || '{}') || {}
  } catch {
    return {}
  }
}
const saveChoices = (choices) => {
  try {
    localStorage.setItem(CHOICES_KEY, JSON.stringify(choices))
  } catch {
    /* storage unavailable: asked again next time */
  }
}

const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const isPdf = (file) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '')
const readAsDataUrl = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })

export default function ImportScreenshots() {
  const { user } = useAuth()
  const { toast } = useToast()
  const today = useToday()
  const { settings, loading: settingsLoading, save: saveSettings } = useSettings()
  const sources = {
    expenses: useCollection('expenses'),
    income: useCollection('income'),
    transfers: useCollection('transfers'),
    recharges: useCollection('pasmoRecharges'),
    officeItems: useCollection('officeReimbursements'),
    passes: useCollection('commutePasses'),
    withdrawals: useCollection('withdrawals'),
    accountEntries: useCollection('accountEntries'),
    trips: useCollection('commuteTrips'),
    storePoints: useCollection('storePoints'),
  }
  const journeys = useCollection('trips')
  const recurring = useRecurring()

  const [allowed, setAllowed] = useState(() => aiEnabled('statements'))
  const [pictures, setPictures] = useState([])
  const [choices, setChoices] = useState(loadChoices)
  // Opened from an account's history (Wallet), usually with the pictures
  // already chosen there. They belong to that account unless a picture plainly
  // is another app's. For this visit only: an account chosen by hand wins.
  const location = useLocation()
  const navigate = useNavigate()
  const importFor = location.state?.importFor || ''
  const incoming = useRef(location.state?.files || null)
  const [handPicked, setHandPicked] = useState(() => new Set())
  const [lastSaved, setLastSaved] = useState(null)
  const [edits, setEdits] = useState({})
  const [saved, setSaved] = useState(() => new Set())
  const [reading, setReading] = useState(null) // { at, of }
  const [failed, setFailed] = useState([]) // files to try again
  const [notice, setNotice] = useState('')
  const fileRef = useRef(null)
  const nextId = useRef(0)
  const saving = useRef(false)

  const lists = [...Object.values(sources), journeys]
  // Half-loaded records would look like "nothing logged yet" and everything
  // would be offered again.
  const ready = !settingsLoading && !recurring.loading && lists.every((c) => !c.loading && !c.error)
  const broken = lists.some((c) => c.error)

  const dataKeys = Object.keys(sources)
  const data = useMemo(
    () => ({ ...Object.fromEntries(dataKeys.map((k) => [k, sources[k].data])), recurring: recurring.data }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [...dataKeys.map((k) => sources[k].data), recurring.data]
  )
  const accounts = useMemo(() => settings?.accounts || [], [settings?.accounts])
  const chosen = useMemo(() => {
    const next = { ...choices }
    for (const p of pictures) {
      if (!p.forPlace || handPicked.has(p.app)) continue
      const places = importPlaces(accounts, countryOfApp(p.app))
      if (places.some((x) => x.label === p.forPlace) && !guessPlace(p.app, places)) next[p.app] = { ...next[p.app], place: p.forPlace }
    }
    return next
  }, [choices, pictures, accounts, handPicked])
  const groups = useMemo(
    () => (ready ? planImport({ pictures, choices: chosen, edits, saved, data, settings, today }) : []),
    [ready, pictures, chosen, edits, saved, data, settings, today]
  )

  const balances = useMemo(
    () => checkBalances(groups, { pictures, data, accounts }),
    [groups, pictures, data, accounts]
  )
  const points = useMemo(() => pointsCheck(groups, { pictures, data, accounts }), [groups, pictures, data, accounts])
  const lines = groups.flatMap((g) => g.lines)
  const picked = lines.filter((l) => l.pick && !l.problem)
  const waiting = lines.filter((l) => l.pick && l.problem).length
  // Yen and rupees are never added together.
  const spent = ['JP', 'IN']
    .map((country) => [country, picked.filter((l) => l.country === country && ['spent', 'fee'].includes(l.kind)).reduce((s, l) => s + cashOf(l), 0)])
    .filter(([, sum]) => sum > 0)
    .map(([country, sum]) => formatByCountry(sum, country))
    .join(' + ')
  const needsPayPay =
    !accounts.some((a) => /paypay/i.test(a.label || '')) &&
    lines.some((l) => l.country === 'JP' && /paypay|ペイペイ/i.test(`${l.text} ${l.shop}`))
  const paypayPicture = groups.some((g) => g.app === 'paypay' && !g.place)

  // One at a time: the free plan allows a few requests a minute, and a phone
  // has one slow uplink.
  const read = async (files) => {
    const list = files.slice(0, MAX_PICTURES)
    setNotice(files.length > MAX_PICTURES ? `Only the first ${MAX_PICTURES} pictures were read. Add the rest after this.` : '')
    setFailed([])
    if (!isOnline()) {
      setNotice('You are offline. Reading a picture needs the internet.')
      setFailed(list)
      return
    }
    const bad = []
    const empty = []
    let reason = ''
    for (const [i, file] of list.entries()) {
      setReading({ at: i + 1, of: list.length })
      try {
        if (isPdf(file) && file.size > MAX_PDF_BYTES) throw new Error('That PDF is too big. Take screenshots of it instead.')
        const image = isPdf(file) ? await readAsDataUrl(file) : await compressImage(file, { maxBytes: 1_500_000, sharp: true })
        for (let tries = 0; rateCheck().reason === 'debounce' && tries < 5; tries++) await wait(400)
        const result = await readStatement(image, { hint: importFor })
        if (result.lines.length === 0) empty.push({ n: i + 1, why: result.why })
        else setPictures((p) => [...p, { id: `p${nextId.current++}`, ...result, forPlace: importFor }])
      } catch (err) {
        reason = /PDF is too big/.test(err?.message) ? err.message : failureText(err)
        bad.push(file)
      }
    }
    setReading(null)
    setFailed(bad)
    const notes = []
    if (bad.length > 0) notes.push(`${count(bad.length, 'picture')} could not be read. ${reason}`)
    // Which ones, and why, so the right picture can be taken again.
    const which = (list) => `${list.length === 1 ? 'Picture' : 'Pictures'} ${list.map((e) => e.n).join(', ')}`
    const amounts = empty.filter((e) => e.why === 'amounts')
    const other = empty.filter((e) => e.why !== 'amounts')
    if (amounts.length > 0) notes.push(`${which(amounts)}: lines were found, but no amount on them could be read. Take the screenshot with the amounts in full.`)
    if (other.length > 0) notes.push(`${which(other)}: no transaction list was found. Use a screenshot of the history list itself (取引履歴).`)
    if (notes.length > 0) setNotice(notes.join(' '))
  }

  // Pictures chosen on an account's history are read as soon as the page is
  // open, and taken out of the page's history so Back does not read them again.
  useEffect(() => {
    const files = incoming.current
    if (!files?.length) return
    incoming.current = null
    navigate(location.pathname, { replace: true, state: { importFor } })
    if (hasApiKey()) read(files)
    else setFailed(files)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleFiles = (event) => {
    const files = [...(event.target.files || [])]
    event.target.value = '' // so the same picture can be chosen again
    if (files.length > 0) read(files)
  }

  const choose = () => {
    if (!allowed) {
      setAiEnabled('statements', true)
      setAllowed(true)
    }
    fileRef.current?.click()
  }

  const edit = (id, patch) => setEdits((e) => ({ ...e, [id]: { ...e[id], ...patch } }))
  const setChoice = (app, patch) => {
    // Chosen by hand: that wins over where the page was opened from.
    if (patch.place) setHandPicked((s) => new Set([...s, app]))
    const next = { ...choices, [app]: { ...choices[app], ...patch } }
    saveChoices(next)
    setChoices(next)
  }

  const fixBalance = (group) => {
    const { ops, undo } = balanceFix(balances[group.app], group.place, { data, accounts })
    try {
      const { ids } = queueOps(user.uid, ops, { label: `${group.place.label} balance` })
      toast(`✓ ${group.place.label} now matches the picture`, {
        actionLabel: 'Undo',
        duration: UNDO_MS,
        onAction: () => queueOps(user.uid, undo(ids), { label: `Undo ${group.place.label} balance` }),
      })
    } catch (err) {
      toast(`⚠️ ${err?.message || 'Could not save.'}`)
    }
  }

  const fixPoints = () => {
    try {
      const { ids } = queueOps(user.uid, pointsFix(points), { label: 'PayPay Points' })
      toast(`✓ PayPay Points now match the picture`, {
        actionLabel: 'Undo',
        duration: UNDO_MS,
        onAction: () => queueOps(user.uid, ids.map((id) => ({ op: 'delete', name: 'storePoints', id })), { label: 'Undo PayPay Points' }),
      })
    } catch (err) {
      toast(`⚠️ ${err?.message || 'Could not save.'}`)
    }
  }

  const addPayPay = () => {
    const account = { id: `acct-${Date.now()}`, label: 'PayPay', country: 'JP', type: 'debit', openingBalance: null, openingBalanceAt: null }
    Promise.resolve()
      .then(() => saveSettings({ accounts: [...accounts, account] }))
      .catch(() => toast('⚠️ Could not add PayPay. Try again.'))
    toast('PayPay added to your Wallet')
  }

  const save = () => {
    if (saving.current || picked.length === 0) return
    saving.current = true
    const done = []
    const written = []
    const salaryBefore = settings?.salaryLoggedMonth ?? null
    let salaryMarked = false
    try {
      for (const { ops, ids } of saveBatches(groups, { accounts, trips: journeys.data, settings })) {
        // A change to a saved payment carries its own way back.
        const plainOps = ops.map(({ undo: _undo, ...o }) => o)
        const result = queueOps(user.uid, plainOps, { label: `📷 ${count(ids.length, 'imported line')}` })
        done.push(...ids)
        ops.forEach((o, i) => {
          if (o.undo) written.push(o.undo)
          else if (o.op === 'set') written.push({ op: 'delete', name: o.name, id: result.ids[i] })
          else if (o.name === 'profile') salaryMarked = true
        })
      }
    } catch (err) {
      toast(`⚠️ ${err?.message || 'Could not save.'} ${done.length > 0 ? 'The rest is still in the list.' : 'Nothing was saved.'}`)
    }
    saving.current = false
    if (done.length === 0) return
    setSaved((s) => new Set([...s, ...done]))
    const ids = new Set(done)
    // What went where, said plainly: the toast is gone in seconds.
    setLastSaved(
      groups
        .map((g) => {
          const mine = g.lines.filter((l) => ids.has(l.id))
          if (!g.place || mine.length === 0) return null
          const yen = mine.filter((l) => l.kind !== 'points')
          const sum = (list) => list.reduce((s, l) => s + cashOf(l), 0)
          const moves = {}
          for (const l of yen.filter((x) => x.kind === 'move' && x.other)) moves[l.other] = (moves[l.other] || 0) + (l.dir === 'in' ? -l.amount : l.amount)
          return {
            key: g.place.key,
            label: g.place.label,
            country: g.place.country,
            n: mine.length,
            // History opens at the newest of them.
            month: mine.map((l) => l.date).filter(Boolean).sort().at(-1)?.slice(0, 7) || null,
            out: sum(yen.filter((l) => l.dir === 'out')),
            in: sum(yen.filter((l) => l.dir === 'in')),
            points:
              mine.filter((l) => l.kind === 'points').reduce((s, l) => s + (l.dir === 'in' ? l.amount : -l.amount), 0) -
              mine.reduce((s, l) => s + (l.points || 0), 0),
            moves: Object.entries(moves),
          }
        })
        .filter(Boolean)
    )
    for (const { place, lines: own } of groups) {
      for (const l of own) {
        if (ids.has(l.id) && l.kind === 'spent') recordStore(l.shop, { category: l.category, paymentMethod: place.label, country: place.country })
      }
    }
    toast(`✓ ${count(done.length, 'line')} added`, {
      actionLabel: 'Undo',
      duration: UNDO_MS,
      onAction: () => {
        if (salaryMarked) written.push({ op: 'update', name: 'profile', id: 'settings', data: { salaryLoggedMonth: salaryBefore } })
        for (let i = 0; i < written.length; i += 400) queueOps(user.uid, written.slice(i, i + 400), { label: 'Undo import' })
        setSaved((s) => new Set([...s].filter((id) => !ids.has(id))))
        setLastSaved(null)
      },
    })
  }

  return (
    <div className="space-y-4 pb-4 lg:mx-auto lg:max-w-2xl">
      <div className="card space-y-3 p-4">
        <input ref={fileRef} type="file" accept="image/*,application/pdf" multiple onChange={handleFiles} aria-label="Screenshots" className="hidden" />
        <div className="flex items-center gap-3">
          <span className="icon-tile">
            <ImagePlus size={16} aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold text-white">{importFor ? `Upload ${importFor} history` : 'Import screenshots'}</h2>
            <p className="text-xs text-gray-400">
              Screenshots or a PDF from MUFG, Pasmo, PayPay, your Indian bank or UPI
            </p>
          </div>
        </div>
        {pictures.length === 0 && !reading && (
          <p className="text-xs leading-relaxed text-gray-400">
            Choose one or more pictures, even from different apps. You check the list before anything is saved, and
            anything already in the app is left out.
          </p>
        )}
        {!hasApiKey() ? (
          <GeminiKey />
        ) : (
          <>
            {!allowed && (
              <p className="rounded-xl bg-amber-500/10 px-3 py-2.5 text-xs leading-relaxed text-amber-300">
                The pictures are sent to Google’s Gemini to be read. On its free plan Google may use them to improve its
                products, so crop out anything private. The app does not keep the pictures.
              </p>
            )}
            <button type="button" onClick={choose} disabled={Boolean(reading)} className="btn-primary flex min-h-12 w-full items-center justify-center gap-2 text-sm">
              {reading ? (
                <>
                  <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                  Reading {reading.of > 1 ? `${reading.at} of ${reading.of}` : 'the picture'}…
                </>
              ) : (
                <>
                  <ImagePlus size={16} aria-hidden="true" />
                  {!allowed ? 'OK, choose pictures' : pictures.length > 0 ? 'Add more pictures' : 'Choose pictures'}
                </>
              )}
            </button>
          </>
        )}
        {notice && (
          <p role="status" className="text-xs leading-relaxed text-amber-300">
            {notice}
          </p>
        )}
        {failed.length > 0 && !reading && (
          <button type="button" onClick={() => read(failed)} className="btn-ghost min-h-11 w-full text-sm">
            Try {failed.length === 1 ? 'it' : 'them'} again
          </button>
        )}
      </div>

      {lastSaved?.length > 0 && (
        <section className="card space-y-2 p-4" aria-label="Saved">
          <p className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
            <CheckCircle2 size={16} aria-hidden="true" />
            Saved
          </p>
          {lastSaved.map((s) => {
            const fmt = (n) => formatByCountry(n, s.country)
            return (
              <div key={s.key} className="flex items-center justify-between gap-3">
                <div className="min-w-0 text-xs leading-relaxed text-gray-300">
                  <p>
                    <span className="font-semibold text-white">{s.label}</span>: {count(s.n, 'line')}
                    {s.out > 0 && ` · −${fmt(s.out)}`}
                    {s.in > 0 && ` · +${fmt(s.in)}`}
                  </p>
                  {s.moves.map(([other, amount]) => (
                    <p key={other}>
                      {other} {amount < 0 ? '−' : '+'}
                      {fmt(Math.abs(amount))} (your own money moved)
                    </p>
                  ))}
                  {s.points !== 0 && (
                    <p>
                      PayPay Points {s.points > 0 ? '+' : '−'}
                      {Math.abs(s.points).toLocaleString()} pt
                    </p>
                  )}
                  <Link to="/history" state={{ historyPlace: s.key }} className="inline-flex min-h-10 items-center text-indigo-300 underline">
                    {s.label} alone, with its tally
                  </Link>
                </div>
                <Link
                  to="/history"
                  state={{ historyTab: 'all', ...(s.month ? { historyMonth: s.month } : {}) }}
                  className="btn-ghost flex min-h-11 shrink-0 items-center px-3 text-xs"
                >
                  See in History
                </Link>
              </div>
            )
          })}
        </section>
      )}

      {broken && pictures.length > 0 && (
        <p className="card p-4 text-xs text-amber-300">
          Your records could not be loaded, so doubles cannot be checked. Open the app again when the connection is better.
        </p>
      )}
      {!ready && !broken && pictures.length > 0 && <Skeleton className="h-48 w-full" />}

      {(needsPayPay || paypayPicture) && (
        <div className="card flex items-center gap-3 p-4">
          <span className="icon-tile">
            <Wallet size={16} aria-hidden="true" />
          </span>
          <p className="min-w-0 flex-1 text-xs text-gray-300">
            PayPay is not in your Wallet yet. Add it, so charging it counts as moving money and not as spending.
          </p>
          <button type="button" onClick={addPayPay} aria-label="Add PayPay" className="btn-primary min-h-11 shrink-0 px-4 text-sm">
            Add
          </button>
        </div>
      )}

      {groups.map((group) => (
        <Group
          key={group.app}
          group={group}
          accounts={accounts}
          onEdit={edit}
          balance={balances[group.app]}
          points={group.app === 'paypay' ? points : null}
          onFixPoints={fixPoints}
          onPlace={(place) => setChoice(group.app, { place })}
          onRed={(redMeans) => setChoice(group.app, { redMeans })}
          onFix={() => fixBalance(group)}
        />
      ))}

      {lines.length > 0 && (
        <div className="sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-20 lg:bottom-6">
          <div className="rounded-2xl border border-indigo-300/30 bg-neutral-900/95 p-3 shadow-[0_12px_32px_rgb(0_0_0/0.6)] backdrop-blur">
            <button type="button" onClick={save} disabled={picked.length === 0} className="btn-primary min-h-12 w-full text-sm">
              {picked.length === 0
                ? saved.size > 0 && waiting === 0 ? 'All done' : 'Nothing to add'
                : `Add ${count(picked.length, 'line')}${spent ? ` · ${spent} spent` : ''}`}
            </button>
            {waiting > 0 && (
              <p className="pt-2 text-center text-xs text-amber-300">
                {count(waiting, 'line')} {waiting === 1 ? 'needs' : 'need'} an answer first
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function Group({ group, accounts, balance, points, onEdit, onPlace, onRed, onFix, onFixPoints }) {
  const by = (...statuses) => group.lines.filter((l) => statuses.includes(l.status))
  const check = by('check')
  const fresh = by('new')
  const rest = by('logged', 'paired', 'skip', 'saved')
  const list = (items) => (
    <ul className="divide-y divide-white/5">
      {items.map((line) => (
        <ImportLine key={line.id} line={line} place={group.place} accounts={accounts} onEdit={(patch) => onEdit(line.id, patch)} />
      ))}
    </ul>
  )

  return (
    <section aria-label={group.label} className="card space-y-3 p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-white">{group.label}</h3>
          <p className="truncate text-xs text-gray-400">
            {count(group.pictures, 'picture')} · {count(group.lines.length, 'line')}
            {group.repeats > 0 && ` · ${group.repeats} repeated left out`}
          </p>
        </div>
        <label className="min-w-0 max-w-[55%]">
          <span className="sr-only">Account for {group.label}</span>
          <select className="input min-w-0" value={group.place?.label || ''} onChange={(e) => onPlace(e.target.value)}>
            {!group.place && <option value="">Choose account…</option>}
            {group.places.map((p) => (
              <option key={p.key}>{p.label}</option>
            ))}
          </select>
        </label>
      </div>

      {!group.place && (
        <p className="text-xs text-amber-300">
          {group.country === 'IN' && group.places.length === 1 ? (
            <>
              Add your Indian bank account in <Link to="/settings" className="font-semibold underline">Settings</Link> first. Or
              choose UPI to save only what you spent.
            </>
          ) : (
            'Choose the account these lines belong to.'
          )}
        </p>
      )}

      {group.askRed && check.length + fresh.length > 0 && (
        <div className="flex items-center justify-between gap-2 rounded-xl bg-white/[0.04] px-3 py-2">
          <p className="text-xs text-gray-300">
            <span className="font-semibold text-red-400">Red</span> amounts are
          </p>
          <div className="flex gap-1.5" role="group" aria-label="What red means">
            {[['out', 'Money out'], ['in', 'Money in']].map(([dir, label]) => (
              <button
                key={dir}
                type="button"
                aria-pressed={group.redMeans === dir}
                onClick={() => onRed(dir)}
                className={`min-h-10 rounded-full px-3 text-xs font-semibold touch-manipulation ${
                  group.redMeans === dir ? 'bg-indigo-600 text-white' : 'bg-white/5 text-gray-300'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      {check.length > 0 && (
        <div>
          <h4 className="text-xs font-semibold text-amber-300">Not sure: check these ({check.length})</h4>
          <p className="text-xs text-gray-400">
            These are not ticked. Open each one, fix it if needed, and tick it only if it is right and really missing.
          </p>
          {list(check)}
        </div>
      )}
      {fresh.length > 0 && (
        <div>
          <h4 className="text-xs font-semibold text-indigo-300">To add ({fresh.length})</h4>
          {list(fresh)}
        </div>
      )}
      {rest.length > 0 && (
        <details className="group">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between text-xs font-semibold text-gray-400 touch-manipulation [&::-webkit-details-marker]:hidden">
            Left out or already in the app ({rest.length})
            <ChevronDown size={14} aria-hidden="true" className="transition-transform group-open:rotate-180" />
          </summary>
          {list(rest)}
        </details>
      )}
      {balance && <BalanceCheck check={balance} place={group.place} onFix={onFix} />}
      {points && <PointsCheck check={points} onFix={onFixPoints} />}
    </section>
  )
}
