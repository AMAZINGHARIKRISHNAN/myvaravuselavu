import { useMemo, useRef, useState } from 'react'
import { format } from 'date-fns'
import { Banknote, Landmark, ChartPie, Repeat, Target, Lock, LogOut, Sparkles, HardDriveDownload, Menu } from 'lucide-react'
import { useSettings } from '../hooks/useSettings'
import { useAuth } from '../context/AuthContext'
import AiSettings from '../components/ai/AiSettings'
import { useToast } from '../context/ToastContext'
import { useRecurring } from '../hooks/useRecurring'
import { useUndoableDelete } from '../hooks/useUndoableDelete'
import { useCollection } from '../hooks/useCollection'
import { useAccountBalances } from '../hooks/useAccountBalances'
import { fetchCollectionOnce, queueOps } from '../lib/firestore'
import { SOURCE_FIELDS, retagAllOps, detectRenames } from '../lib/renameSource'
import { sumByCategory } from '../lib/money'
import { recurringCountry, resumeMark } from '../lib/recurringDue'
import { monthRange } from '../lib/dateRanges'
import { CATEGORIES } from '../lib/constants'
import { formatJPY, formatByCountry, toDate, startOfDay, toDateInputValue, parseDateInput } from '../lib/format'
import { hasPin, setPin as savePin, clearPin, verifyPin } from '../lib/appLock'
import { saveBackupNow, parseBackup, applyBackup, restoreWarning } from '../lib/backup'
import Skeleton from '../components/ui/Skeleton'
import RecurringForm from '../components/entry/RecurringForm'
import CollapsibleSection from '../components/ui/CollapsibleSection'
import ShortcutSetup from '../components/shortcut/ShortcutSetup'
import EveningReminder from '../components/shortcut/EveningReminder'
import CommuteMode from '../components/commute/CommuteMode'
import MenuSettings from '../components/settings/MenuSettings'
import OldRecords from '../components/settings/OldRecords'
import ToEnglish from '../components/settings/ToEnglish'
import { useToday } from '../hooks/useToday'

// A hand-picked "as of" day counts from the start of that day.
const startOfDayIso = (value) => (startOfDay(value) || new Date()).toISOString()

export default function Settings() {
  const { settings, loading, save } = useSettings()
  const { user, logout } = useAuth()
  const recurring = useRecurring()
  // Live balances, shown next to each account so the effect of the reconcile
  // point (and of every logged entry) is visible right where it's configured.
  const { balances } = useAccountBalances()
  const { toast } = useToast()
  const [retagging, setRetagging] = useState(false)
  const recurringUndo = useUndoableDelete(recurring.remove, 'Recurring item')
  const [editingRecurring, setEditingRecurring] = useState(null)
  const [showRecurringForm, setShowRecurringForm] = useState(false)
  const [savedMsg, setSavedMsg] = useState('')

  // Unsaved edits, per field. Every field shows its edit if there is one and
  // the saved value otherwise. An effect used to copy the whole settings doc
  // into the form on every change, so saving one section — or any other
  // screen writing settings — wiped what you had typed in all the others.
  const [draft, setDraft] = useState({})
  const edit = (key) => (value) =>
    setDraft((d) => ({ ...d, [key]: typeof value === 'function' ? value(d[key] ?? saved(key)) : value }))
  const saved = (key) => {
    switch (key) {
      case 'accounts':
        return settings?.accounts ?? []
      case 'budgets':
        return settings?.budgets ?? {}
      case 'familyGoalLabel':
        return settings?.familyGoalLabel ?? ''
      default:
        return String(settings?.[key] ?? '')
    }
  }
  const field = (key) => draft[key] ?? saved(key)
  const salaryAmount = field('salaryAmount')
  const salaryDate = field('salaryDate')
  const accounts = field('accounts')
  const budgets = field('budgets')
  const emergencyFundGoal = field('emergencyFundGoal')
  const familyGoalLabel = field('familyGoalLabel')
  const familyGoalTarget = field('familyGoalTarget')
  const monthlySavingsTarget = field('monthlySavingsTarget')
  const setSalaryAmount = edit('salaryAmount')
  const setSalaryDate = edit('salaryDate')
  const setAccounts = edit('accounts')
  const setBudgets = edit('budgets')
  const setEmergencyFundGoal = edit('emergencyFundGoal')
  const setFamilyGoalLabel = edit('familyGoalLabel')
  const setFamilyGoalTarget = edit('familyGoalTarget')
  const setMonthlySavingsTarget = edit('monthlySavingsTarget')

  // Current-month spend per category, shown next to each budget input so
  // setting a cap isn't a guess. Same totals the budget alerts use — yen only,
  // since budgets are in yen and rupee spending used to be added in as yen.
  const today = useToday()
  const currentRange = useMemo(() => monthRange(0, today), [today])
  const monthExpenses = useCollection('expenses', { dateRange: currentRange })
  const spendByCategory = useMemo(() => sumByCategory(monthExpenses.data, 'JP'), [monthExpenses.data])

  // Saves a section without waiting for the server: the write is on the
  // phone at once, and waiting for the answer offline meant "Saved" never came.
  // A refusal puts the edits back and says so.
  const commit = (data, keys, what) => {
    const kept = Object.fromEntries(keys.filter((k) => k in draft).map((k) => [k, draft[k]]))
    setDraft((d) => {
      const next = { ...d }
      keys.forEach((k) => delete next[k])
      return next
    })
    Promise.resolve()
      .then(() => save(data))
      .catch(() => {
        setDraft((d) => ({ ...kept, ...d }))
        toast(`⚠️ Could not save ${what} — try again`)
      })
    flashSaved()
  }

  const handleSaveSalary = (e) => {
    e.preventDefault()
    commit(
      { salaryAmount: parseFloat(salaryAmount) || 0, salaryDate: parseInt(salaryDate, 10) || 1 },
      ['salaryAmount', 'salaryDate'],
      'salary'
    )
  }

  const flashSaved = () => {
    setSavedMsg('Saved')
    setTimeout(() => setSavedMsg(''), 1500)
  }

  const addAccount = () => {
    setAccounts((prev) => [
      ...prev,
      { id: `acct-${Date.now()}`, label: '', country: 'JP', type: 'debit' },
    ])
  }

  const updateAccount = (id, patch) => {
    setAccounts((prev) => prev.map((a) => (a.id === id ? { ...a, ...patch } : a)))
  }

  const removeAccount = (id) => {
    setAccounts((prev) => prev.filter((a) => a.id !== id))
  }

  const handleSaveAccounts = async () => {
    if (retagging) return
    // Normalize balances; a changed balance re-anchors the reconcile point so
    // only records logged after it move the running balance.
    //
    // A balance typed in now is anchored to NOW: the figure from the bank app
    // already contains this morning's coffee, so a midnight anchor would take
    // it off a second time. A day picked by hand counts from the start of that
    // day. An untouched anchor is kept exactly as it was.
    const orig = new Map((settings?.accounts || []).map((a) => [a.id, a]))
    const normalized = accounts.map((a) => {
      const parsed =
        a.openingBalance === '' || a.openingBalance === null || a.openingBalance === undefined
          ? null
          : parseFloat(a.openingBalance)
      const balance = Number.isFinite(parsed) ? parsed : null
      const prev = orig.get(a.id)
      const changed = balance !== (prev?.openingBalance ?? null)
      // An explicitly picked "as of" day always wins; otherwise a new or
      // changed balance counts from today, and an untouched one keeps its day.
      const pickedAt = a.openingBalanceAt !== prev?.openingBalanceAt ? a.openingBalanceAt : null
      const at = pickedAt
        ? startOfDayIso(pickedAt)
        : changed || !prev?.openingBalanceAt
          ? new Date().toISOString()
          : prev.openingBalanceAt
      return {
        ...a,
        openingBalance: balance,
        openingBalanceAt: balance === null ? null : at,
      }
    })
    const renames = detectRenames(settings?.accounts || [], normalized)
    if (renames.length === 0) {
      commit({ accounts: normalized }, ['accounts'], 'accounts')
      return
    }
    // A renamed account takes its history with it: every record that named the
    // old label is re-tagged. The records are read FIRST and the new name is
    // written in the same commit as the re-tags (the last one, when there are
    // too many for one). It used to save the name, then read — so a failed
    // read left every old record pointing at a name that no longer existed.
    setRetagging(true)
    let loaded
    try {
      loaded = {}
      for (const { name } of SOURCE_FIELDS) {
        loaded[name] = await fetchCollectionOnce(user.uid, name)
      }
    } catch {
      setRetagging(false)
      toast('⚠️ Could not read your records to move them to the new name — nothing was renamed. Try again.')
      return
    }
    const ops = retagAllOps(renames, loaded)
    const settingsOp = { op: 'update', name: 'profile', id: 'settings', data: { accounts: normalized } }
    try {
      // Firestore caps a commit at 500 writes.
      const CHUNK = 450
      for (let i = 0; i < ops.length; i += CHUNK) {
        const chunk = ops.slice(i, i + CHUNK)
        const last = i + CHUNK >= ops.length
        queueOps(user.uid, last ? [...chunk, settingsOp] : chunk, { label: 'Account rename' })
      }
      if (ops.length === 0) queueOps(user.uid, [settingsOp], { label: 'Account rename' })
    } catch {
      setRetagging(false)
      toast('⚠️ Could not save the rename — try again')
      return
    }
    setDraft((d) => {
      const next = { ...d }
      delete next.accounts
      return next
    })
    setRetagging(false)
    toast(
      ops.length > 0
        ? `✓ Renamed · ${ops.length} record${ops.length === 1 ? '' : 's'} moved to ${renames.map((r) => r.to).join(', ')}`
        : '✓ Renamed — no past records referenced the old name'
    )
    flashSaved()
  }

  const updateBudget = (category, value) => {
    setBudgets((prev) => ({ ...prev, [category]: value }))
  }

  const handleSaveBudgets = () => {
    const cleaned = Object.fromEntries(
      Object.entries(budgets)
        .map(([k, v]) => [k, parseFloat(v) || 0])
        .filter(([, v]) => v > 0)
    )
    // Saved as the whole map (see saveSettings), so a cleared budget really
    // goes rather than surviving a merge.
    commit({ budgets: cleaned }, ['budgets'], 'budgets')
  }

  const handleSaveGoals = (e) => {
    e.preventDefault()
    commit(
      {
        emergencyFundGoal: parseFloat(emergencyFundGoal) || 0,
        familyGoalLabel: familyGoalLabel.trim(),
        familyGoalTarget: parseFloat(familyGoalTarget) || 0,
        monthlySavingsTarget: parseFloat(monthlySavingsTarget) || 0,
      },
      ['emergencyFundGoal', 'familyGoalLabel', 'familyGoalTarget', 'monthlySavingsTarget'],
      'goals'
    )
  }

  // Doesn't wait for the server; a refusal comes back as a toast. Resuming
  // marks the paused months as done, so they aren't posted on resume.
  const togglePaused = (r) => {
    const patch = r.active ? { active: false } : { active: true, lastGeneratedMonth: resumeMark(r, today) }
    Promise.resolve()
      .then(() => recurring.update(r.id, patch))
      .catch(() => toast(`⚠️ Could not ${r.active ? 'pause' : 'resume'} ${r.label} — try again`))
  }

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-48 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    )
  }

  return (
    <div className="space-y-3 lg:mx-auto lg:max-w-3xl">
      {user && (
        <div className="card flex items-center gap-3 p-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-sm font-bold text-white dark:bg-indigo-500">
            {user.email?.[0]?.toUpperCase()}
          </div>
          <div className="min-w-0">
            <p className="text-sm font-medium text-gray-900 truncate dark:text-gray-100">{user.email}</p>
            <p className="text-xs text-gray-500 dark:text-gray-400">Owner account</p>
          </div>
        </div>
      )}

      <div className="space-y-3">

      <CollapsibleSection
        icon={<Landmark size={16} />}
        title="Accounts"
        subtitle={`${accounts.length} account${accounts.length === 1 ? '' : 's'}`}
      >
        <div className="space-y-3">
          {accounts.map((account) => (
            <div key={account.id} className="space-y-2 rounded-xl border border-gray-200 bg-gray-100/80 p-3 dark:border-transparent dark:bg-neutral-800/50">
              <div className="flex gap-2 items-center">
                <input
                  type="text"
                  placeholder="Label"
                  value={account.label}
                  onChange={(e) => updateAccount(account.id, { label: e.target.value })}
                  className="input min-w-0 flex-1"
                />
                <select
                  value={account.country}
                  onChange={(e) => updateAccount(account.id, { country: e.target.value })}
                  className="input w-20"
                >
                  <option value="JP">JP</option>
                  <option value="IN">IN</option>
                </select>
                <button
                  type="button"
                  onClick={() => removeAccount(account.id)}
                  className="text-red-500 text-xs px-2 py-2 font-medium dark:text-red-400"
                >
                  Remove
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="block text-[11px] text-gray-500 space-y-1 dark:text-gray-400">
                  Starting balance ({account.country === 'IN' ? 'INR' : 'JPY'})
                  <input
                    type="number"
                    step="any"
                    placeholder="Empty = start from zero"
                    value={account.openingBalance ?? ''}
                    onChange={(e) => updateAccount(account.id, { openingBalance: e.target.value })}
                    className="input"
                  />
                </label>
                {/* The reconcile point. Records dated before it are ignored, so
                    it must sit on or before the first entry you want counted. */}
                <label className="block text-[11px] text-gray-500 space-y-1 dark:text-gray-400">
                  Counting from
                  <input
                    type="date"
                    value={
                      account.openingBalanceAt ? toDateInputValue(account.openingBalanceAt) : ''
                    }
                    onChange={(e) =>
                      updateAccount(account.id, {
                        openingBalanceAt: parseDateInput(e.target.value)?.toISOString() ?? null,
                      })
                    }
                    className="input"
                  />
                </label>
              </div>
              {/* What the app actually shows right now, so it's obvious the
                  logs are moving the number — the box above never changes. */}
              {(() => {
                const live = balances.find((b) => b.id === account.id)
                if (!live) {
                  return (
                    <p className="text-[11px] text-amber-600 dark:text-amber-400">
                      Not saved yet — hit Save accounts and it appears on your dashboard and wallet.
                    </p>
                  )
                }
                return (
                  <p className="text-[11px] text-gray-500 dark:text-gray-400">
                    Now:{' '}
                    <span className="font-semibold text-gray-800 dark:text-gray-100">
                      {formatByCountry(live.balance, account.country)}
                    </span>{' '}
                    {account.openingBalanceAt
                      ? `— starting balance moved by everything logged since ${toDate(account.openingBalanceAt)?.toLocaleDateString()}`
                      : '— starting from zero, counting every entry ever logged against it. Type the real balance to reconcile.'}
                  </p>
                )
              })()}
            </div>
          ))}
        </div>
        <p className="text-[11px] text-gray-500 dark:text-gray-400">
          Balances move with everything that names the account: expenses paid with it, income and
          transfers into it, card top-ups and cash withdrawals out of it, and any ➕/➖ entry you
          log. Re-enter the real balance anytime to reconcile — that resets "counting from" to
          today, so set it back if you want older entries counted.
        </p>
        <button type="button" onClick={addAccount} className="btn-ghost w-full py-2 text-xs border-dashed">
          + Add account
        </button>
        <button type="button" onClick={handleSaveAccounts} disabled={retagging} className="btn-primary w-full py-2.5 text-sm">
          {retagging ? 'Moving records to the new name…' : 'Save accounts'}
        </button>
        <p className="text-[11px] text-gray-400 dark:text-gray-500">
          Renaming an account brings its whole history along — every expense, income, transfer,
          top-up, withdrawal and ➕/➖ entry that named the old label is re-tagged automatically.
        </p>
      </CollapsibleSection>

      <CollapsibleSection
        icon={<Banknote size={16} />}
        title="Salary"
        subtitle={`${formatJPY(parseFloat(salaryAmount) || 0)} · day ${salaryDate || '—'}`}
      >
        <form onSubmit={handleSaveSalary} className="space-y-3">
          <label className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
            Salary amount (JPY)
            <input
              type="number"
              step="any"
              value={salaryAmount}
              onChange={(e) => setSalaryAmount(e.target.value)}
              className="input"
            />
          </label>
          <label className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
            Salary date (day of month)
            <input
              type="number"
              min="1"
              max="31"
              value={salaryDate}
              onChange={(e) => setSalaryDate(e.target.value)}
              className="input"
            />
          </label>
          <button type="submit" className="btn-primary w-full py-2.5 text-sm">
            Save salary
          </button>
        </form>
      </CollapsibleSection>

      <CollapsibleSection
        icon={<ChartPie size={16} />}
        title="Monthly budgets"
        subtitle={`${Object.values(budgets).filter((v) => parseFloat(v) > 0).length} categor${
          Object.values(budgets).filter((v) => parseFloat(v) > 0).length === 1 ? 'y' : 'ies'
        } capped`}
      >
        <div className="grid grid-cols-2 gap-3">
          {CATEGORIES.map((category) => (
            <label key={category} className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
              {category}
              <input
                type="number"
                step="any"
                placeholder="—"
                value={budgets[category] ?? ''}
                onChange={(e) => updateBudget(category, e.target.value)}
                className="input"
              />
              <span className="block text-[11px] text-gray-500 dark:text-gray-400">
                {formatJPY(spendByCategory[category] || 0)} spent this month
              </span>
            </label>
          ))}
        </div>
        <button type="button" onClick={handleSaveBudgets} className="btn-primary w-full py-2.5 text-sm">
          Save budgets
        </button>
      </CollapsibleSection>

      <CollapsibleSection
        icon={<Repeat size={16} />}
        title="Recurring"
        subtitle={`${recurring.data.length} item${recurring.data.length === 1 ? '' : 's'} · reminded each month`}
      >
        <div className="space-y-2">
          {recurring.data.length === 0 && (
            <p className="text-xs text-gray-500 text-center py-2 dark:text-gray-400">None yet</p>
          )}
          {recurring.data.filter((r) => !recurringUndo.pendingIds.has(r.id)).map((r) => (
            <div
              key={r.id}
              className="flex items-center justify-between rounded-xl border border-gray-200 bg-gray-100/80 px-3 py-2 dark:border-transparent dark:bg-neutral-800/50"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium text-gray-800 truncate dark:text-gray-100">
                  {r.kind === 'income' ? '💰' : r.kind === 'transfer' ? '💸' : '🧾'} {r.label}
                </p>
                {/* Which account it comes out of, and whether it posts by
                    itself — both are things you can only get wrong silently. */}
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  {formatByCountry(r.amount, recurringCountry(r, settings?.accounts || []))} · day {r.dayOfMonth}
                  {r.kind === 'expense' && r.paymentMethod ? ` · ${r.paymentMethod}` : ''}
                  {r.kind === 'income' && r.account ? ` · into ${r.account}` : ''}
                  {r.kind === 'transfer' && r.fromAccount ? ` · from ${r.fromAccount}` : ''}
                  {r.active && (r.autoPost ? ' · auto' : ' · needs a tap')}
                  {!r.active && ' · paused'}
                </p>
              </div>
              <div className="flex gap-2 text-xs font-medium shrink-0">
                <button
                  type="button"
                  onClick={() => togglePaused(r)}
                  className="text-gray-500 dark:text-gray-400"
                >
                  {r.active ? 'Pause' : 'Resume'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingRecurring(r)
                    setShowRecurringForm(true)
                  }}
                  className="text-indigo-600 dark:text-indigo-400"
                >
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => recurringUndo.requestDelete(r.id)}
                  className="text-red-500 dark:text-red-400"
                >
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
        <button
          type="button"
          onClick={() => {
            setEditingRecurring(null)
            setShowRecurringForm(true)
          }}
          className="btn-ghost w-full py-2 text-xs border-dashed"
        >
          + Add recurring
        </button>
      </CollapsibleSection>

      {showRecurringForm && (
        <RecurringForm initial={editingRecurring} onClose={() => setShowRecurringForm(false)} />
      )}

      <CollapsibleSection
        icon={<Target size={16} />}
        title="Goals"
        subtitle="Drives the emergency fund tracker & family goal"
      >
        <form onSubmit={handleSaveGoals} className="space-y-3">
          <label className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
            Monthly savings target (JPY) — drives "safe to spend"
            <input
              type="number"
              step="any"
              placeholder="e.g. 80000"
              value={monthlySavingsTarget}
              onChange={(e) => setMonthlySavingsTarget(e.target.value)}
              className="input"
            />
          </label>
          <label className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
            Emergency fund goal (JPY)
            <input
              type="number"
              step="any"
              placeholder="e.g. 500000"
              value={emergencyFundGoal}
              onChange={(e) => setEmergencyFundGoal(e.target.value)}
              className="input"
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
              Family goal label
              <input
                type="text"
                placeholder="e.g. New house"
                value={familyGoalLabel}
                onChange={(e) => setFamilyGoalLabel(e.target.value)}
                className="input"
              />
            </label>
            <label className="block text-xs text-gray-500 space-y-1 dark:text-gray-400">
              Family goal target (INR)
              <input
                type="number"
                step="any"
                placeholder="e.g. 1000000"
                value={familyGoalTarget}
                onChange={(e) => setFamilyGoalTarget(e.target.value)}
                className="input"
              />
            </label>
          </div>
          <button type="submit" className="btn-primary w-full py-2.5 text-sm">
            Save goals
          </button>
        </form>
      </CollapsibleSection>

      <CommuteMode compact />

      <CollapsibleSection
        icon={<Sparkles size={16} />}
        title="AI (Gemini)"
        subtitle="Receipts, payslips, describe-it entry and insights"
      >
        <AiSettings />
      </CollapsibleSection>

      <CollapsibleSection icon={<Menu size={16} />} title="Menu" subtitle="Hide pages you don’t use">
        <MenuSettings />
      </CollapsibleSection>

      <OldRecords />
      <ToEnglish />

      <CollapsibleSection
        icon={<HardDriveDownload size={16} />}
        title="Backup"
        subtitle="Everything in one file — records, recurring & settings"
      >
        <BackupSettings uid={user?.uid} lastBackupAt={settings?.lastBackupAt} />
      </CollapsibleSection>

      <CollapsibleSection
        icon={<Sparkles size={16} />}
        title="iPhone Shortcut"
        subtitle="Log without opening the app, and an evening reminder"
      >
        <ShortcutSetup />
        <EveningReminder />
      </CollapsibleSection>

      <CollapsibleSection icon={<Lock size={16} />} title="App lock" subtitle="Optional device PIN">
        <AppLockSettings />
      </CollapsibleSection>

      </div>

      <button
        type="button"
        onClick={logout}
        className="card flex w-full items-center gap-3 p-4 text-left transition-transform active:scale-[0.99] touch-manipulation"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-red-50 text-red-500 dark:bg-red-500/10 dark:text-red-400">
          <LogOut size={15} aria-hidden="true" />
        </span>
        <span className="text-sm font-medium text-red-600 dark:text-red-400">Sign out</span>
      </button>

      {savedMsg && (
        <p className="text-xs text-green-600 text-center font-medium dark:text-green-400">
          ✓ {savedMsg}
        </p>
      )}
    </div>
  )
}

function BackupSettings({ uid, lastBackupAt }) {
  const { toast } = useToast()
  const [busy, setBusy] = useState('')
  const fileRef = useRef(null)

  const handleDownload = async () => {
    setBusy('export')
    try {
      await saveBackupNow(uid)
      toast('✓ Backup downloaded — keep it somewhere safe')
    } catch {
      toast('⚠️ Backup failed — check your connection')
    }
    setBusy('')
  }

  const handleRestoreFile = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = '' // allow re-picking the same file
    if (!file) return
    setBusy('restore')
    try {
      const backup = parseBackup(await file.text())
      // Says plainly that anything deleted since the backup comes back.
      const ok = window.confirm(restoreWarning(backup))
      if (ok) {
        const restored = await applyBackup(uid, backup)
        toast(`✓ Restored ${restored} records`)
      }
    } catch (err) {
      toast(`⚠️ ${err.message || 'Restore failed'}`)
    }
    setBusy('')
  }

  return (
    <div className="space-y-2">
      <p className="text-[11px] text-gray-500 dark:text-gray-400">
        The free plan has no server backups, so Home reminds you to save one of these every month. Restoring
        never duplicates: records keep their identity, and anything added since the backup stays.
      </p>
      <p className="text-xs text-gray-300">
        Last backup: {lastBackupAt ? format(new Date(lastBackupAt), 'd MMM yyyy') : 'none yet'}
      </p>
      <button
        type="button"
        disabled={!uid || busy !== ''}
        onClick={handleDownload}
        className="btn-primary w-full py-2.5 text-sm disabled:opacity-50"
      >
        {busy === 'export' ? 'Preparing…' : '⬇ Download full backup'}
      </button>
      <button
        type="button"
        disabled={!uid || busy !== ''}
        onClick={() => fileRef.current?.click()}
        className="btn-ghost w-full py-2 text-xs"
      >
        {busy === 'restore' ? 'Restoring…' : '⬆ Restore from backup file'}
      </button>
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        onChange={handleRestoreFile}
        className="hidden"
      />
    </div>
  )
}

function AppLockSettings() {
  const { toast } = useToast()
  const [locked, setLocked] = useState(hasPin())
  const [currentPin, setCurrentPin] = useState('')
  const [newPin, setNewPin] = useState('')
  const [error, setError] = useState('')

  const handleSetPin = async (e) => {
    e.preventDefault()
    if (newPin.length < 4) {
      setError('PIN must be at least 4 digits')
      return
    }
    await savePin(newPin)
    setLocked(true)
    setNewPin('')
    setCurrentPin('')
    setError('')
    toast('✓ App lock enabled')
  }

  const handleRemovePin = async (e) => {
    e.preventDefault()
    if (!(await verifyPin(currentPin))) {
      setError('Incorrect PIN')
      return
    }
    clearPin()
    setLocked(false)
    setCurrentPin('')
    setError('')
    toast('App lock disabled')
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-gray-500 dark:text-gray-400">
        Require a PIN to open the app on this device
      </p>
      {/* Said plainly rather than implied. The PIN is stored as an unsalted
          hash in this browser's storage and guards a session that is already
          signed in — it keeps a glance out, not an attacker. Your data is
          protected by the Firebase account, not by this. */}
      <p className="text-[11px] text-gray-400 dark:text-gray-500">
        A convenience lock, not a security boundary — it stops someone glancing at your phone, not
        someone determined. Your data is protected by your account sign-in.
      </p>

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      {locked ? (
        <form onSubmit={handleRemovePin} className="flex gap-2">
          <input
            type="password"
            inputMode="numeric"
            placeholder="Enter PIN to remove lock"
            value={currentPin}
            onChange={(e) => setCurrentPin(e.target.value)}
            className="input min-w-0 flex-1"
          />
          <button type="submit" className="btn-ghost px-4 text-sm">
            Remove
          </button>
        </form>
      ) : (
        <form onSubmit={handleSetPin} className="flex gap-2">
          <input
            type="password"
            inputMode="numeric"
            placeholder="Set a 4+ digit PIN"
            value={newPin}
            onChange={(e) => setNewPin(e.target.value)}
            className="input min-w-0 flex-1"
          />
          <button type="submit" className="btn-primary px-4 text-sm">
            Enable
          </button>
        </form>
      )}
    </div>
  )
}
