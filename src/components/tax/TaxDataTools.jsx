import { useRef, useState } from 'react'
import { AlertTriangle, Download, Loader2, Lock, LockOpen, Trash2, Upload } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { useCollection } from '../../hooks/useCollection'
import { fetchCollectionOnce, queueOps } from '../../lib/firestore'
import { downloadBlob } from '../../lib/tax/download'
import {
  PLAIN_PARTS,
  SEALED_PARTS,
  backupDocument,
  backupKeyCheck,
  backupSummary,
  deleteAllOps,
  incompleteFiles,
  opBatches,
  parseBackup,
  restoreOps,
} from '../../lib/tax/taxBackup'
import { TAX_COLLECTIONS } from '../../lib/tax/taxModel'
import { lockSession, sessionKey } from '../../lib/tax/taxSession'
import BottomSheet from '../ui/BottomSheet'
import { todayInJapan } from './labels'

// The outbox shows this label in plain text, so it says nothing more.
const LABEL = 'Tax data'
const OFFLINE = 'Connect to the internet first.'
const CONFIRM_WORD = 'DELETE'

const readText = (file) =>
  typeof file.text === 'function'
    ? file.text()
    : new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = () => reject(new Error('Could not read the file.'))
        reader.readAsText(file)
      })

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

// Backup, restore and "delete all" for the Tax tab. Shown inside the open
// vault. Nothing here decrypts a record: the backup is the stored, encrypted
// data as it is.
export default function TaxDataTools() {
  const { user } = useAuth()
  const { toast } = useToast()
  const transfers = useCollection('transfers')
  const input = useRef(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [restoring, setRestoring] = useState(null) // { backup, summary, match, blocked }
  const [deleting, setDeleting] = useState(false)

  const online = () => {
    if (globalThis.navigator?.onLine === false) throw new Error(OFFLINE)
  }
  const readAll = async (names = TAX_COLLECTIONS) =>
    Object.fromEntries(await Promise.all(names.map(async (name) => [name, await fetchCollectionOnce(user.uid, name)])))
  // One batch at a time, each confirmed by the server before the next.
  const send = async (batches) => {
    for (const ops of batches) {
      const { done } = queueOps(user.uid, ops, { label: LABEL })
      const result = await done
      if (!result?.ok) throw new Error('The server did not accept all of it. Check the connection and try again.')
    }
  }

  const download = async () => {
    setBusy('backup')
    setError('')
    try {
      online()
      const collections = await readAll()
      const backup = backupDocument(collections, { transfers: transfers.data })
      downloadBlob(new Blob([JSON.stringify(backup)], { type: 'application/json' }), `tax-backup-${todayInJapan()}.json`)
      const broken = incompleteFiles(collections)
      toast(
        broken
          ? `⚠️ Backup downloaded, but ${plural(broken, 'document is', 'documents are')} incomplete. Upload ${broken === 1 ? 'it' : 'them'} again and make a new backup.`
          : '✓ Tax backup downloaded. It opens only with your vault passphrase.'
      )
    } catch (err) {
      setError(err?.message || 'Could not make the backup.')
    } finally {
      setBusy('')
    }
  }

  const pick = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setBusy('restore')
    setError('')
    try {
      const backup = parseBackup(await readText(file))
      const summary = backupSummary(backup)
      const match = await backupKeyCheck(backup, sessionKey())
      let blocked = ''
      if (match === 'different') {
        online()
        const here = await readAll(TAX_COLLECTIONS.filter((n) => n !== 'taxVault' && n !== 'taxFileChunks'))
        if (!summary.hasVault) blocked = 'This backup was made with another vault and does not include it, so it could never be opened.'
        else if (Object.values(here).some((rows) => rows.length > 0)) {
          blocked = 'This backup was made with another vault. Its records cannot be mixed with the ones here. Delete all tax data, set up a vault, then restore.'
        }
      }
      setRestoring({ backup, summary, match, blocked })
    } catch (err) {
      setError(err?.message || 'Could not read that file.')
    } finally {
      setBusy('')
    }
  }

  const restore = async () => {
    const { backup, match } = restoring
    setBusy('restore')
    setError('')
    try {
      online()
      const batches = restoreOps(backup, { keepVault: match !== 'different', transferIds: transfers.data.map((t) => t.id) })
      const count = batches.reduce((s, ops) => s + ops.length, 0)
      if (count === 0) {
        toast('Nothing in that backup to restore.')
      } else {
        await send(batches)
        if (match === 'different') lockSession()
        toast(`✓ Restored ${plural(count, 'record')}.${match === 'different' ? ' Unlock with the passphrase of that backup.' : ''}`)
      }
      setRestoring(null)
    } catch (err) {
      setError(err?.message || 'Could not restore.')
      setRestoring(null)
    } finally {
      setBusy('')
    }
  }

  const removeAll = async () => {
    setBusy('delete')
    setError('')
    try {
      online()
      const ops = deleteAllOps(await readAll(), { transfers: transfers.data })
      if (ops.length) await send(opBatches(ops))
      setDeleting(false)
      lockSession()
      toast('Tax data deleted.')
    } catch (err) {
      setDeleting(false)
      setError(`${err?.message || 'Could not delete.'} Some tax data may be left: try again.`)
    } finally {
      setBusy('')
    }
  }

  const waiting = Boolean(busy) || transfers.loading
  const action = 'flex min-h-11 w-full items-center justify-center gap-2 rounded-xl px-3 text-sm font-semibold disabled:opacity-50'

  return (
    <section aria-label="Your tax data" className="card space-y-3 p-4">
      <h2 className="text-sm font-semibold text-gray-900 dark:text-white">Your tax data</h2>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1 rounded-xl bg-emerald-500/10 px-3 py-2">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
            <Lock size={12} /> Encrypted, here and in a backup
          </p>
          <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-gray-700 dark:text-gray-300">
            {SEALED_PARTS.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
        <div className="space-y-1 rounded-xl bg-amber-500/10 px-3 py-2">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
            <LockOpen size={12} /> Not encrypted: anyone with the file can read
          </p>
          <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-gray-700 dark:text-gray-300">
            {PLAIN_PARTS.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      </div>
      <p className="text-[11px] text-gray-500 dark:text-gray-400">
        A backup opens only with your vault passphrase. Keep the file somewhere safe, and never next to the passphrase.
      </p>

      <button type="button" onClick={download} disabled={waiting} className={`${action} bg-indigo-600 text-white dark:bg-indigo-500`}>
        {busy === 'backup' ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />} {busy === 'backup' ? 'Making the backup…' : 'Download backup'}
      </button>
      <button type="button" onClick={() => input.current?.click()} disabled={waiting} className={`${action} bg-gray-200 text-gray-800 dark:bg-neutral-800 dark:text-gray-200`}>
        {busy === 'restore' ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />} Restore from a backup file
      </button>
      <input ref={input} type="file" accept="application/json,.json" onChange={pick} aria-label="Tax backup file" className="hidden" />
      <button type="button" onClick={() => setDeleting(true)} disabled={waiting} className={`${action} border border-red-500/40 text-red-700 dark:text-red-300`}>
        <Trash2 size={15} /> Delete all tax data
      </button>

      {error && (
        <p role="alert" className="flex gap-1.5 text-xs text-red-600 dark:text-red-400">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" /> {error}
        </p>
      )}

      {restoring && <RestoreSheet {...restoring} busy={busy === 'restore'} onConfirm={restore} onClose={() => !busy && setRestoring(null)} />}
      {deleting && <DeleteSheet busy={busy === 'delete'} onConfirm={removeAll} onClose={() => !busy && setDeleting(false)} />}
    </section>
  )
}

function RestoreSheet({ summary, match, blocked, busy, onConfirm, onClose }) {
  const rows = [
    ['Family members', summary.people],
    ['Documents', summary.documents],
    ['Plans', summary.plans],
    ['Tax certificates', summary.certificates],
    ['Deadlines', summary.deadlines],
    ['Transfers with tax links', summary.transferLinks],
  ]
  return (
    <BottomSheet onClose={onClose} title="Restore this backup?">
      <p className="text-xs text-gray-700 dark:text-gray-300">Backup made on {summary.madeOn}. It holds:</p>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-gray-800 dark:text-gray-200">
        {rows.map(([label, n]) => (
          <div key={label} className="flex justify-between gap-2 rounded-lg bg-gray-100 px-2 py-1 dark:bg-neutral-800">
            <dt>{label}</dt>
            <dd className="font-semibold">{n}</dd>
          </div>
        ))}
      </dl>
      {blocked ? (
        <p role="alert" className="flex gap-1.5 rounded-xl bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" /> Cannot restore. {blocked}
        </p>
      ) : (
        <>
          <p className="flex gap-1.5 rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
            <span>
              This overwrites. Every record in the backup replaces the one here now. Anything you deleted since comes back. Records added since are kept. Tax links
              are put back only on transfers that still exist.
            </span>
          </p>
          {match === 'different' ? (
            <p className="flex gap-1.5 rounded-xl bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" />
              <span>This backup was made with another vault. Restoring replaces the vault here, and you will need the passphrase that backup was made with.</span>
            </p>
          ) : (
            <p className="text-[11px] text-gray-500 dark:text-gray-400">Your vault and its passphrase stay as they are now.</p>
          )}
          <button type="button" onClick={onConfirm} disabled={busy} className="btn-primary flex w-full items-center justify-center gap-2 py-3 text-sm disabled:opacity-50">
            {busy && <Loader2 size={15} className="animate-spin" />} {busy ? 'Restoring…' : 'Restore and overwrite'}
          </button>
        </>
      )}
      <button type="button" onClick={onClose} disabled={busy} className="min-h-11 w-full rounded-xl text-sm font-medium text-gray-600 dark:text-gray-300">
        Cancel
      </button>
    </BottomSheet>
  )
}

function DeleteSheet({ busy, onConfirm, onClose }) {
  const [typed, setTyped] = useState('')
  const ready = typed === CONFIRM_WORD
  const submit = (e) => {
    e.preventDefault()
    if (ready && !busy) onConfirm()
  }
  return (
    <BottomSheet as="form" onSubmit={submit} onClose={onClose} title="Delete all tax data?">
      <p className="flex gap-1.5 rounded-xl bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
        <AlertTriangle size={14} className="mt-0.5 shrink-0" />
        <span>
          This deletes every family member, bank detail, document, plan, tax certificate and deadline, and the vault itself. It cannot be undone. Download a backup
          first if you may want it back.
        </span>
      </p>
      <p className="text-xs text-gray-700 dark:text-gray-300">Your transfers stay, with their amounts and dates. They only lose their tax links: who they were for, the route and the receipt.</p>
      <label className="block space-y-1 text-xs text-gray-500 dark:text-gray-400">
        Type {CONFIRM_WORD} to confirm
        <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} className="input" />
      </label>
      <button type="submit" disabled={!ready || busy} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-red-600 px-3 text-sm font-semibold text-white disabled:opacity-40">
        {busy ? <Loader2 size={15} className="animate-spin" /> : <Trash2 size={15} />} {busy ? 'Deleting…' : 'Delete everything'}
      </button>
      <button type="button" onClick={onClose} disabled={busy} className="min-h-11 w-full rounded-xl text-sm font-medium text-gray-600 dark:text-gray-300">
        Keep my tax data
      </button>
    </BottomSheet>
  )
}
