import { useEffect, useState } from 'react'
import { Loader2, Lock, LockOpen, KeyRound } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { useCollection } from '../../hooks/useCollection'
import { queueOps, vaultExistsOnServer } from '../../lib/firestore'
import { hasPin, verifyPin } from '../../lib/appLock'
import { changePassphrase, createVault, passphraseProblem, passphraseProblemWithPin, unlockVault, WrongPassphraseError } from '../../lib/tax/vault'
import { isLockWarning, isSessionOpen, lockSession, openSession, subscribeLockWarning, subscribeSession, touchSession } from '../../lib/tax/taxSession'
import BottomSheet from '../ui/BottomSheet'
import Portal from '../ui/Portal'
import Skeleton from '../ui/Skeleton'

// Bank details, birth dates and documents are encrypted with a key that only
// your vault passphrase opens. This gate sets the vault up, opens it, and
// locks it again (by hand, or after 5 minutes without use).
const pinCheck = () => (hasPin() ? verifyPin : null)

export default function VaultGate({ children }) {
  const vault = useCollection('taxVault')
  const [open, setOpen] = useState(isSessionOpen())
  const [changing, setChanging] = useState(false)
  const [closing, setClosing] = useState(isLockWarning())
  useEffect(() => subscribeSession(setOpen), [])
  useEffect(() => subscribeLockWarning(setClosing), [])

  if (vault.loading) return <Skeleton className="h-40 w-full" />
  const meta = vault.data.find((d) => d.id === 'main')
  if (!meta) return <SetupVault />
  if (!open) return <UnlockVault meta={meta} />
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2 rounded-xl bg-emerald-500/10 px-3 py-2">
        <p className="flex items-center gap-1.5 text-[11px] text-emerald-700 dark:text-emerald-300">
          <LockOpen size={13} /> Vault open. It locks after 5 minutes without use.
        </p>
        <div className="flex shrink-0 gap-1">
          <button type="button" onClick={() => setChanging(true)} className="min-h-9 rounded-lg px-2 text-[11px] font-medium text-gray-600 dark:text-gray-300">
            Passphrase
          </button>
          <button type="button" onClick={lockSession} className="flex min-h-9 items-center gap-1 rounded-lg bg-gray-200 px-2.5 text-[11px] font-semibold text-gray-800 dark:bg-neutral-800 dark:text-gray-200">
            <Lock size={12} /> Lock
          </button>
        </div>
      </div>
      {closing && (
        // Above any open sheet, so a half-filled form can be kept.
        <Portal>
        <div role="alert" className="fixed inset-x-3 top-3 z-[60] mx-auto flex max-w-md items-center justify-between gap-3 rounded-2xl bg-amber-500 px-4 py-3 text-sm font-medium text-black shadow-2xl">
          <span>The vault locks in 60 seconds. Anything not saved will be lost.</span>
          <button type="button" onClick={touchSession} className="min-h-11 shrink-0 rounded-xl bg-black px-3 text-xs font-semibold text-white">
            Stay unlocked
          </button>
        </div>
        </Portal>
      )}
      {children}
      {changing && <ChangePassphrase meta={meta} onClose={() => setChanging(false)} />}
    </div>
  )
}

function PassField({ label, value, onChange, autoComplete = 'new-password' }) {
  return (
    <label className="block space-y-1 text-xs text-gray-500 dark:text-gray-400">
      {label}
      <input type="password" value={value} onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete} className="input" />
    </label>
  )
}

function SetupVault() {
  const { user } = useAuth()
  const [first, setFirst] = useState('')
  const [second, setSecond] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const hint = first ? passphraseProblem(first) : null

  const create = async (e) => {
    e.preventDefault()
    setError('')
    const problem = await passphraseProblemWithPin(first, { isPin: pinCheck() })
    if (problem) return setError(problem)
    if (first !== second) return setError('The two passphrases are different.')
    setBusy(true)
    try {
      if (await vaultExistsOnServer(user.uid)) {
        setError('A vault already exists. Wait a moment for it to load, then unlock it.')
        return
      }
      const { meta, key } = await createVault(first)
      queueOps(user.uid, [{ op: 'set', name: 'taxVault', id: 'main', data: meta }], { label: 'Tax vault' })
      openSession(key)
    } catch (err) {
      setError(err?.code === 'unavailable' ? 'Connect to the internet to set up the vault.' : err?.message || 'Could not set up the vault.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={create} className="card space-y-3 p-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-white">
        <KeyRound size={16} /> Set up the tax vault
      </h2>
      <p className="text-xs text-gray-600 dark:text-gray-300">
        Bank details, birth dates and documents are encrypted on this phone before they are saved. Choose a passphrase
        for them, different from your app PIN.
      </p>
      <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300">
        Write it down somewhere safe. If it is forgotten, nobody can open the encrypted details again, not even you.
      </p>
      <PassField label="Passphrase (12+ characters, or a few words)" value={first} onChange={setFirst} />
      {hint && <p className="text-[11px] text-gray-500 dark:text-gray-400">{hint}</p>}
      <PassField label="Type it again" value={second} onChange={setSecond} />
      {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
      <button type="submit" disabled={busy} className="btn-primary flex w-full items-center justify-center gap-2 py-3 text-sm disabled:opacity-50">
        {busy && <Loader2 size={15} className="animate-spin" />} {busy ? 'Setting up…' : 'Create the vault'}
      </button>
    </form>
  )
}

function UnlockVault({ meta }) {
  const [pass, setPass] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const unlock = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      openSession(await unlockVault(meta, pass))
    } catch (err) {
      setError(err instanceof WrongPassphraseError ? err.message : err?.message || 'Could not open the vault.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={unlock} className="card space-y-3 p-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-white">
        <Lock size={16} /> Tax vault locked
      </h2>
      <p className="text-xs text-gray-600 dark:text-gray-300">Enter your vault passphrase to see family details and documents.</p>
      <PassField label="Vault passphrase" value={pass} onChange={setPass} autoComplete="current-password" />
      {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
      <button type="submit" disabled={busy || !pass} className="btn-primary flex w-full items-center justify-center gap-2 py-3 text-sm disabled:opacity-50">
        {busy && <Loader2 size={15} className="animate-spin" />} {busy ? 'Opening…' : 'Unlock'}
      </button>
    </form>
  )
}

function ChangePassphrase({ meta, onClose }) {
  const { user } = useAuth()
  const { toast } = useToast()
  const [old, setOld] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const save = async (e) => {
    e.preventDefault()
    setError('')
    const problem = await passphraseProblemWithPin(next, { isPin: pinCheck() })
    if (problem) return setError(problem)
    if (next !== again) return setError('The two new passphrases are different.')
    setBusy(true)
    try {
      const fresh = await changePassphrase(meta, old, next)
      queueOps(user.uid, [{ op: 'set', name: 'taxVault', id: 'main', data: fresh }], { label: 'Vault passphrase' })
      toast('✓ Passphrase changed. Nothing had to be encrypted again.')
      onClose()
    } catch (err) {
      setError(err instanceof WrongPassphraseError ? 'The current passphrase is wrong.' : err?.message || 'Could not change it.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <BottomSheet as="form" onSubmit={save} onClose={onClose} title="Change vault passphrase">
      <PassField label="Current passphrase" value={old} onChange={setOld} autoComplete="current-password" />
      <PassField label="New passphrase" value={next} onChange={setNext} />
      <PassField label="New passphrase again" value={again} onChange={setAgain} />
      {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
      <button type="submit" disabled={busy} className="btn-primary flex w-full items-center justify-center gap-2 py-3 text-sm disabled:opacity-50">
        {busy && <Loader2 size={15} className="animate-spin" />} Change passphrase
      </button>
    </BottomSheet>
  )
}
