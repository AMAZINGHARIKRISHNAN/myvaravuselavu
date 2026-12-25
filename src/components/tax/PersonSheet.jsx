import { useState } from 'react'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { queueOps } from '../../lib/firestore'
import { EXCEPTIONS, RELATIONS, forbiddenNumberWarning, personRecord } from '../../lib/tax/taxModel'
import { personDeleteOps } from '../../lib/tax/taxActions'
import { masked, sessionKey } from '../../lib/tax/taxSession'
import BottomSheet from '../ui/BottomSheet'
import { EXCEPTION_LABEL, RELATION_LABEL, yen } from './labels'

const NEVER_STORE = 'Never store My Number, Aadhaar, PAN, bank passwords, PINs, OTPs or card numbers here.'

const whereOf = (p) => (p?.livesWithMe ? 'withMe' : p && p.livesAbroad === false ? 'japan' : 'abroad')

function Field({ label, children, hint }) {
  return (
    <label className="block space-y-1 text-xs text-gray-500 dark:text-gray-400">
      {label}
      {children}
      {hint}
    </label>
  )
}

function Tick({ checked, onChange, children }) {
  return (
    <label className="flex items-start gap-2 text-xs text-gray-700 dark:text-gray-200">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-indigo-600" />
      <span>{children}</span>
    </label>
  )
}

// Add, edit or delete a family member. Date of birth and bank details are
// encrypted with the vault key before anything is saved.
export default function PersonSheet({ person = null, year, rules, files = [], transfers = [], onClose }) {
  const { user } = useAuth()
  const { toast } = useToast()
  const editing = Boolean(person)
  const [nickname, setNickname] = useState(person?.nickname || '')
  const [relation, setRelation] = useState(person?.relation || 'father')
  const [birth, setBirth] = useState(person?.birth || '')
  const [where, setWhere] = useState(whereOf(person))
  const [exception, setException] = useState(person?.exception || 'none')
  const [incomeUnderLimit, setIncomeUnderLimit] = useState(person?.incomeUnderLimit?.[year] === true)
  const saved = person?.bank || {}
  const [bank, setBank] = useState({
    holder: saved.holder || '',
    bank: saved.bank || '',
    branch: saved.branch || '',
    ifsc: saved.ifsc || '',
    number: '',
    type: saved.type || '',
    notes: saved.notes || '',
  })
  const [dropNumber, setDropNumber] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [deleting, setDeleting] = useState(false)
  const keptNumber = dropNumber ? '' : saved.number || ''
  const limit = rules?.incomeTax.dependentIncomeLimit.value
  const setBankField = (k) => (e) => setBank((b) => ({ ...b, [k]: e.target.value }))
  const warning = forbiddenNumberWarning(bank.notes) || forbiddenNumberWarning(nickname)

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    if (birth && !/^\d{4}-\d{2}-\d{2}$/.test(birth)) return setError('Enter the date of birth as a full date.')
    setBusy(true)
    try {
      const record = await personRecord(
        {
          nickname,
          relation,
          birth,
          livesAbroad: where === 'abroad',
          livesWithMe: where === 'withMe',
          exception,
          incomeUnderLimit: { ...person?.incomeUnderLimit, [year]: incomeUnderLimit },
          docs: person?.docs,
          bank: { ...bank, number: bank.number.trim() || keptNumber },
        },
        sessionKey()
      )
      queueOps(
        user.uid,
        [editing ? { op: 'update', name: 'taxPeople', id: person.id, data: record } : { op: 'set', name: 'taxPeople', data: record }],
        { label: 'Family member' }
      )
      toast(editing ? `✓ ${record.nickname} saved` : `✓ ${record.nickname} added`)
      onClose()
    } catch (err) {
      setError(err?.message || 'Could not save.')
    } finally {
      setBusy(false)
    }
  }

  const remove = () => {
    queueOps(user.uid, personDeleteOps(person, files, transfers), { label: 'Family member' })
    toast(`${person.nickname} deleted`)
    onClose()
  }

  return (
    <BottomSheet as="form" onSubmit={submit} onClose={onClose} title={editing ? `Edit ${person.nickname}` : 'Add a family member'}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Name you use">
          <input value={nickname} onChange={(e) => setNickname(e.target.value)} placeholder="e.g. Appa" maxLength={40} className="input" />
        </Field>
        <Field label="Relation">
          <select value={relation} onChange={(e) => setRelation(e.target.value)} className="input">
            {RELATIONS.map((r) => (
              <option key={r} value={r}>
                {RELATION_LABEL[r]}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="Date of birth (encrypted)">
        <input type="date" value={birth} onChange={(e) => setBirth(e.target.value)} className="input" />
      </Field>
      <Field label="Where they live">
        <select value={where} onChange={(e) => setWhere(e.target.value)} className="input">
          <option value="abroad">Outside Japan (India)</option>
          <option value="withMe">With me in Japan</option>
          <option value="japan">In Japan, not with me</option>
        </select>
      </Field>
      <Field label="Exception" hint={<span className="block text-[11px]">Only matters for someone abroad in the middle age group.</span>}>
        <select value={exception} onChange={(e) => setException(e.target.value)} className="input">
          {EXCEPTIONS.map((x) => (
            <option key={x} value={x}>
              {EXCEPTION_LABEL[x]}
            </option>
          ))}
        </select>
      </Field>
      <Tick checked={incomeUnderLimit} onChange={setIncomeUnderLimit}>
        Their own income for {year} is {limit ? yen(limit) : 'within the dependent limit'} or less. This tick is for {year} only: every new year starts unticked.
      </Tick>

      <fieldset className="space-y-3 rounded-2xl border border-gray-200 p-3 dark:border-white/10">
        <legend className="px-1 text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Bank details (encrypted)</legend>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Account holder">
            <input value={bank.holder} onChange={setBankField('holder')} autoComplete="off" className="input" />
          </Field>
          <Field label="Bank">
            <input value={bank.bank} onChange={setBankField('bank')} autoComplete="off" className="input" />
          </Field>
          <Field label="Branch">
            <input value={bank.branch} onChange={setBankField('branch')} autoComplete="off" className="input" />
          </Field>
          <Field label="IFSC">
            <input value={bank.ifsc} onChange={setBankField('ifsc')} autoComplete="off" className="input uppercase" />
          </Field>
        </div>
        <Field
          label="Account number"
          hint={
            keptNumber ? (
              <span className="flex items-center justify-between text-[11px]">
                Saved: {masked(keptNumber)}. Leave empty to keep it.
                <button type="button" onClick={() => setDropNumber(true)} className="min-h-9 px-2 text-red-600 dark:text-red-400">
                  Remove
                </button>
              </span>
            ) : null
          }
        >
          <input value={bank.number} onChange={setBankField('number')} inputMode="numeric" autoComplete="off" className="input font-mono" />
        </Field>
        <Field label="Account type">
          <input value={bank.type} onChange={setBankField('type')} placeholder="e.g. Savings" autoComplete="off" className="input" />
        </Field>
        <Field label="Notes">
          <textarea value={bank.notes} onChange={setBankField('notes')} rows={2} maxLength={200} className="input" />
        </Field>
        <p className="flex gap-1.5 text-[11px] text-amber-800 dark:text-amber-300">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" /> {NEVER_STORE}
        </p>
        {warning && <p role="alert" className="text-[11px] font-semibold text-red-600 dark:text-red-400">{warning}</p>}
      </fieldset>

      {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
      <button type="submit" disabled={busy} className="btn-primary flex w-full items-center justify-center gap-2 py-3 text-sm disabled:opacity-50">
        {busy && <Loader2 size={15} className="animate-spin" />} {editing ? 'Save' : 'Add'}
      </button>

      {editing && !deleting && (
        <button type="button" onClick={() => setDeleting(true)} className="w-full py-2 text-xs font-medium text-red-600 dark:text-red-400">
          Delete {person.nickname}
        </button>
      )}
      {editing && deleting && (
        <div className="space-y-2 rounded-xl bg-red-500/10 p-3">
          <p className="text-xs text-red-700 dark:text-red-300">
            Delete {person.nickname}, their bank details and their documents? Their transfers stay in Transfers but no longer count for anyone.
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={() => setDeleting(false)} className="btn-ghost min-h-11 flex-1 text-sm">
              Keep
            </button>
            <button type="button" onClick={remove} className="min-h-11 flex-1 rounded-xl bg-red-600 text-sm font-semibold text-white">
              Yes, delete
            </button>
          </div>
        </div>
      )}
    </BottomSheet>
  )
}
