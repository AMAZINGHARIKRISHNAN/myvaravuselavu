import { useEffect, useRef, useState } from 'react'
import { Eye, Loader2, Paperclip, Trash2 } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { queueOps } from '../../lib/firestore'
import { bytesForUpload, notNeededOps, openTaxFile, removeOps, uploadOps } from '../../lib/tax/taxActions'
import { sessionKey } from '../../lib/tax/taxSession'
import BottomSheet from '../ui/BottomSheet'

// One document place: a person's relationship proof, or a transfer's receipt.
// The file is encrypted on the phone, then saved with its link in one go.
//   value   the linked file id, 'not-needed', or empty
//   link    { person, slot } or { transfer, field } (see lib/tax/taxActions)
//   header  the taxFiles record for value, when loaded
export default function DocSlot({ label, value, link, kind, personId = null, year = null, header = null, canSkip = false }) {
  const { user } = useAuth()
  const { toast } = useToast()
  const input = useRef(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [viewing, setViewing] = useState(false)
  const [removing, setRemoving] = useState(false)
  const skipped = value === 'not-needed'
  const attached = Boolean(value) && !skipped

  // The outbox and toasts show only "Tax document": a file name can say too much.
  const save = (ops) => queueOps(user.uid, ops, { label: 'Tax document' })

  const pick = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setBusy(true)
    setError('')
    try {
      const { bytes, mime } = await bytesForUpload(file)
      const { ops } = await uploadOps({ name: file.name, bytes, mime, kind, personId, year, link, replaces: attached ? header : null }, sessionKey())
      save(ops)
      toast(`✓ ${label} saved, encrypted`)
    } catch (err) {
      setError(err?.message || 'Could not save the document.')
    } finally {
      setBusy(false)
    }
  }

  const remove = () => {
    save(removeOps(header, link))
    setRemoving(false)
    toast(`${label} removed`)
  }

  const state = skipped ? 'Not needed' : attached ? 'Attached' : 'Missing'
  const tone = skipped ? 'text-gray-500 dark:text-gray-400' : attached ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-800 dark:text-amber-300'

  return (
    <div className="rounded-xl border border-gray-200 px-3 py-2 dark:border-white/10">
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 text-xs text-gray-800 dark:text-gray-200">
          {label} · <span className={`font-semibold ${tone}`}>{state}</span>
        </p>
        <div className="flex shrink-0 gap-1">
          {attached && (
            <button type="button" onClick={() => setViewing(true)} disabled={!header} aria-label={`View ${label}`} className="flex min-h-9 items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-indigo-700 disabled:opacity-40 dark:text-indigo-300">
              <Eye size={13} /> View
            </button>
          )}
          {!skipped && (
            <button type="button" onClick={() => input.current?.click()} disabled={busy} aria-label={`${attached ? 'Replace' : 'Upload'} ${label}`} className="flex min-h-9 items-center gap-1 rounded-lg bg-gray-200 px-2.5 text-[11px] font-semibold text-gray-800 disabled:opacity-50 dark:bg-neutral-800 dark:text-gray-200">
              {busy ? <Loader2 size={13} className="animate-spin" /> : <Paperclip size={13} />} {attached ? 'Replace' : 'Upload'}
            </button>
          )}
          {attached && (
            <button type="button" onClick={() => setRemoving(true)} aria-label={`Remove ${label}`} className="flex min-h-9 items-center rounded-lg px-2 text-gray-500 dark:text-gray-400">
              <Trash2 size={13} />
            </button>
          )}
          {canSkip && !attached && (
            <button type="button" onClick={() => save(notNeededOps(link.person, link.slot, !skipped))} className="min-h-9 rounded-lg px-2 text-[11px] font-medium text-gray-600 dark:text-gray-300">
              {skipped ? 'Needed after all' : 'Not needed'}
            </button>
          )}
        </div>
      </div>
      <input ref={input} type="file" accept="image/*,application/pdf" onChange={pick} aria-label={`${label} file`} className="hidden" />
      {error && <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">{error}</p>}
      {removing && (
        <div className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-red-500/10 px-2 py-1.5">
          <p className="text-[11px] text-red-700 dark:text-red-300">Delete this document?</p>
          <div className="flex gap-1">
            <button type="button" onClick={() => setRemoving(false)} className="min-h-9 rounded-lg px-2 text-[11px]">
              Keep
            </button>
            <button type="button" onClick={remove} className="min-h-9 rounded-lg bg-red-600 px-2.5 text-[11px] font-semibold text-white">
              Delete
            </button>
          </div>
        </div>
      )}
      {viewing && header && <FileViewer header={header} title={label} onClose={() => setViewing(false)} />}
    </div>
  )
}

// Downloads one document, decrypts it on the phone and shows it. The decrypted
// copy lives only in this sheet and is thrown away when it closes.
export function FileViewer({ header, title, onClose }) {
  const { user } = useAuth()
  const [shown, setShown] = useState(null)
  const [error, setError] = useState('')
  const headerRef = useRef(header)
  const fileId = header.id

  useEffect(() => {
    let live = true
    let url = null
    openTaxFile(user.uid, headerRef.current, sessionKey()).then(
      (file) => {
        if (!live) return
        url = URL.createObjectURL(new Blob([file.bytes], { type: file.mime }))
        setShown({ url, mime: file.mime, name: file.name })
      },
      (err) => live && setError(err?.message || 'Could not open the document.')
    )
    return () => {
      live = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [user.uid, fileId])

  return (
    <BottomSheet onClose={onClose} title={title}>
      {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
      {!shown && !error && (
        <p className="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
          <Loader2 size={14} className="animate-spin" /> Decrypting…
        </p>
      )}
      {shown?.mime === 'application/pdf' && <iframe src={shown.url} title={shown.name} className="h-[60svh] w-full rounded-xl bg-white" />}
      {shown && shown.mime !== 'application/pdf' && <img src={shown.url} alt={shown.name} className="w-full rounded-xl" />}
    </BottomSheet>
  )
}
