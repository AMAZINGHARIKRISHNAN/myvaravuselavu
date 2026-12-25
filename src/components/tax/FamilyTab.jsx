import { useEffect, useMemo, useState } from 'react'
import { ChevronRight, Plus } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { useCollection } from '../../hooks/useCollection'
import { useSettings } from '../../hooks/useSettings'
import { queueOps } from '../../lib/firestore'
import { transferKind } from '../../lib/money'
import { claimStatus, sentYear } from '../../lib/tax/family'
import { RELATIONS, forbiddenNumberWarning, openPerson } from '../../lib/tax/taxModel'
import { sessionKey } from '../../lib/tax/taxSession'
import TransferForm from '../entry/TransferForm'
import BottomSheet from '../ui/BottomSheet'
import Skeleton from '../ui/Skeleton'
import PersonCard from './PersonCard'
import PersonSheet from './PersonSheet'
import TransferTaxSheet from './TransferTaxSheet'
import YearPackButton from './YearPackButton'
import { sentDay, yen } from './labels'

const byRelation = (a, b) => RELATIONS.indexOf(a.relation) - RELATIONS.indexOf(b.relation) || a.nickname.localeCompare(b.nickname)

// The Family sub-tab. Needs an open vault (see VaultGate): birth dates and
// bank details are decrypted here, in memory only.
export default function FamilyTab({ year, rules }) {
  const { user } = useAuth()
  const { toast } = useToast()
  const people = useCollection('taxPeople')
  const transfers = useCollection('transfers')
  const files = useCollection('taxFiles')
  const plans = useCollection('taxPlans')
  const { settings } = useSettings()
  const [opened, setOpened] = useState(null)
  const [openError, setOpenError] = useState('')
  const [editing, setEditing] = useState(null) // a person, 'new', or null
  const [reviewId, setReviewId] = useState(null)
  const [logFor, setLogFor] = useState(null)
  const [planFor, setPlanFor] = useState(null)

  useEffect(() => {
    let live = true
    Promise.all(people.data.map(async (p) => ({ ...(await openPerson(p, sessionKey())), id: p.id })))
      .then((list) => {
        if (!live) return
        setOpened(list.sort(byRelation))
        setOpenError('')
      })
      .catch(() => live && setOpenError('Could not open the family details. Lock the vault and unlock it again.'))
    return () => {
      live = false
    }
  }, [people.data])

  // Only yen leaving Japan can count. Everything else is marked so the rules
  // in lib/tax/family say why it does not.
  const accounts = settings?.accounts
  const marked = useMemo(
    () => transfers.data.map((t) => (transferKind(t, accounts || []) === 'sent' ? t : { ...t, notFromJapan: true })),
    [transfers.data, accounts]
  )

  if (people.loading || transfers.loading || (opened === null && !openError)) return <Skeleton className="h-48 w-full" />
  if (openError) return <p className="card p-4 text-xs text-red-600 dark:text-red-400">{openError}</p>

  const ids = new Set(opened.map((p) => p.id))
  const cards = opened.map((p) => ({
    person: p,
    status: rules ? claimStatus(p, marked, year, rules) : null,
    yearTransfers: marked.filter((t) => t.taxPersonId === p.id && sentYear(t) === year),
    plans: plans.data.filter((x) => x.personId === p.id && x.year === year),
  }))
  const toReview = marked.filter((t) => !t.notFromJapan && sentYear(t) === year && !t.taxIgnore && !ids.has(t.taxPersonId))
  const count = (s) => cards.filter((c) => c.status?.status === s).length
  const reviewing = reviewId ? marked.find((t) => t.id === reviewId) : null

  return (
    <div className="space-y-4">
      {cards.length > 0 && rules && (
        <p className="text-xs text-gray-600 dark:text-gray-300">
          {cards.length} {cards.length === 1 ? 'person' : 'people'} · {count('ready')} ready to claim · {count('action')} need action · {count('no')} do not claim
        </p>
      )}

      {toReview.length > 0 && (
        <section aria-label="Transfers to review" className="card space-y-2 p-4">
          <h2 className="text-sm font-semibold text-gray-900 dark:text-white">Transfers to review ({toReview.length})</h2>
          <p className="text-[11px] text-gray-500 dark:text-gray-400">
            Yen sent home in {year} that is not linked to anyone yet. None of it counts until you say who it was for and how it was sent.
          </p>
          {toReview.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setReviewId(t.id)}
              className="flex w-full items-center justify-between gap-2 rounded-xl border border-gray-200 px-3 py-2 text-left dark:border-white/10"
            >
              <span className="text-xs text-gray-900 dark:text-gray-100">
                {sentDay(t)} · {yen(t.amountSent)}
                {t.recipient ? ` · ${t.recipient}` : ''}
              </span>
              <span className="flex items-center gap-1 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
                Review <ChevronRight size={14} />
              </span>
            </button>
          ))}
        </section>
      )}

      {cards.length === 0 && (
        <div className="card space-y-1 p-4">
          <h2 className="text-sm font-semibold text-gray-900 dark:text-white">No family members yet</h2>
          <p className="text-xs text-gray-600 dark:text-gray-300">Add the people you support. Each one gets a card showing the rule, the money counted and what is still missing.</p>
        </div>
      )}

      {cards.map((c) => (
        <PersonCard
          key={c.person.id}
          {...c}
          year={year}
          rules={rules}
          files={files.data}
          onEdit={() => setEditing(c.person)}
          onReview={(t) => setReviewId(t.id)}
          onLog={() => setLogFor(c.person)}
          onPlan={() => setPlanFor(c.person)}
          onRemovePlan={(p) => {
            queueOps(user.uid, [{ op: 'delete', name: 'taxPlans', id: p.id }], { label: 'Plan' })
            toast('Plan removed')
          }}
        />
      ))}

      <button type="button" onClick={() => setEditing('new')} className="btn-primary flex w-full items-center justify-center gap-2 py-3 text-sm">
        <Plus size={15} /> Add a family member
      </button>

      {cards.length > 0 && rules && <YearPackButton year={year} cards={cards} files={files.data} />}

      {editing && (
        <PersonSheet
          person={editing === 'new' ? null : editing}
          year={year}
          rules={rules}
          files={files.data}
          transfers={transfers.data}
          onClose={() => setEditing(null)}
        />
      )}
      {reviewing && <TransferTaxSheet transfer={reviewing} people={opened} files={files.data} onClose={() => setReviewId(null)} />}
      {logFor && <TransferForm onClose={() => setLogFor(null)} extra={{ taxPersonId: logFor.id }} />}
      {planFor && <PlanSheet person={planFor} year={year} onClose={() => setPlanFor(null)} />}
    </div>
  )
}

// A planned transfer: a reminder of what you mean to send. It is kept in its
// own collection and never counts toward anything.
function PlanSheet({ person, year, onClose }) {
  const { user } = useAuth()
  const { toast } = useToast()
  const [on, setOn] = useState('')
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const warning = forbiddenNumberWarning(note)

  const save = (e) => {
    e.preventDefault()
    const yenAmount = Math.round(Number(amount))
    if (!/^\d{4}-\d{2}-\d{2}$/.test(on) || Number(on.slice(0, 4)) !== year) return setError(`Pick a day in ${year}.`)
    if (!(yenAmount > 0)) return setError('Enter the amount in yen.')
    queueOps(user.uid, [{ op: 'set', name: 'taxPlans', data: { personId: person.id, year, on, amount: yenAmount, note: note.trim().slice(0, 80) } }], { label: 'Plan' })
    toast(`✓ Plan saved for ${person.nickname}. It does not count until it is sent.`)
    onClose()
  }

  return (
    <BottomSheet as="form" onSubmit={save} onClose={onClose} title={`Plan a transfer to ${person.nickname}`}>
      <label className="block space-y-1 text-xs text-gray-500 dark:text-gray-400">
        Day you plan to send it
        <input type="date" value={on} onChange={(e) => setOn(e.target.value)} className="input" />
      </label>
      <label className="block space-y-1 text-xs text-gray-500 dark:text-gray-400">
        Amount in yen
        <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="numeric" className="input" />
      </label>
      <label className="block space-y-1 text-xs text-gray-500 dark:text-gray-400">
        Note
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={80} className="input" />
      </label>
      {warning && <p role="alert" className="text-[11px] text-red-600 dark:text-red-400">{warning}</p>}
      {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
      <button type="submit" className="btn-primary w-full py-3 text-sm">
        Save plan
      </button>
    </BottomSheet>
  )
}
