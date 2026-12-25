import { useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { queueOps } from '../../lib/firestore'
import { RECEIPT_CHECKS, ROUTES, routeInfo, sentYear, transferCount } from '../../lib/tax/family'
import { transferTaxUpdate } from '../../lib/tax/taxModel'
import { formatByCountry } from '../../lib/format'
import BottomSheet from '../ui/BottomSheet'
import DocSlot from './DocSlot'
import { RELATION_LABEL, sentDay, yen } from './labels'

function Tick({ checked, onChange, children }) {
  return (
    <label className="flex items-start gap-2 text-xs text-gray-700 dark:text-gray-200">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-indigo-600" />
      <span>{children}</span>
    </label>
  )
}

// The tax side of one transfer: who it was for, how it was sent, and its
// proof. Only optional tax fields change; the amount and date stay as logged.
// `transfer` is the live record, so a receipt uploaded here is kept on save.
export default function TransferTaxSheet({ transfer, people, files = [], onClose }) {
  const { user } = useAuth()
  const { toast } = useToast()
  const [personId, setPersonId] = useState(transfer.taxPersonId || '')
  const [route, setRoute] = useState(transfer.route || '')
  const [confirmed, setConfirmed] = useState(Boolean(transfer.taxOfficeConfirmed?.on))
  const [confirmedOn, setConfirmedOn] = useState(transfer.taxOfficeConfirmed?.on || '')
  const [confirmedNote, setConfirmedNote] = useState(transfer.taxOfficeConfirmed?.note || '')
  const [feeOnReceipt, setFeeOnReceipt] = useState(transfer.feeOnReceipt === true)
  const [purpose, setPurpose] = useState(transfer.purpose || 'living')
  const [receivedOn, setReceivedOn] = useState(transfer.receivedOn || '')
  const [checks, setChecks] = useState(() => ({ ...transfer.receiptChecks }))
  const [ignore, setIgnore] = useState(transfer.taxIgnore === true)
  const [error, setError] = useState('')

  const year = sentYear(transfer)
  const person = people.find((p) => p.id === personId)
  const needsConfirm = ROUTES[route]?.counts === 'confirmed'
  const fields = transferTaxUpdate({
    taxPersonId: ignore ? null : personId,
    route,
    taxOfficeConfirmed: needsConfirm && confirmed ? { on: confirmedOn, note: confirmedNote } : null,
    feeOnReceipt,
    purpose,
    receivedOn,
    receiptChecks: checks,
    taxIgnore: ignore,
    receiptFileId: transfer.receiptFileId,
    translationFileId: transfer.translationFileId,
  })
  const preview = transferCount({ ...transfer, ...fields }, fields.taxPersonId, year)
  const header = (id) => files.find((f) => f.id === id) || null
  const fee = Number(transfer.fee) || 0

  const save = (e) => {
    e.preventDefault()
    setError('')
    if (needsConfirm && confirmed && !/^\d{4}-\d{2}-\d{2}$/.test(confirmedOn)) return setError('Enter the date the tax office confirmed it.')
    if (needsConfirm && confirmed && !confirmedNote.trim()) return setError('Add a note: who at the tax office confirmed it, and what they said.')
    queueOps(user.uid, [{ op: 'update', name: 'transfers', id: transfer.id, data: fields }], { label: 'Transfer review' })
    toast(preview.counts ? `✓ Saved. Counts ${yen(preview.amount)} for ${person?.nickname}.` : '✓ Saved. It does not count.')
    onClose()
  }

  return (
    <BottomSheet as="form" onSubmit={save} onClose={onClose} title="Review transfer for tax">
      <div className="rounded-xl bg-gray-100 px-3 py-2 text-xs text-gray-700 dark:bg-neutral-800 dark:text-gray-200">
        <p className="font-semibold">
          {sentDay(transfer)} · {yen(transfer.amountSent)} sent
          {fee > 0 && ` (fee ${yen(fee)})`}
        </p>
        <p className="text-[11px] text-gray-500 dark:text-gray-400">
          {transfer.amountReceived ? `${formatByCountry(transfer.amountReceived, transfer.toCountry || 'IN')} received · ` : ''}
          {[transfer.method, transfer.recipient].filter(Boolean).join(' · ')}
        </p>
      </div>

      <Tick checked={ignore} onChange={setIgnore}>
        Not family support (a payment, my own savings, or something else). It never counts and leaves the review list.
      </Tick>

      {!ignore && (
        <>
          <label className="block space-y-1 text-xs text-gray-500 dark:text-gray-400">
            Who it was for
            <select value={personId} onChange={(e) => setPersonId(e.target.value)} className="input">
              <option value="">Choose a person</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nickname} ({RELATION_LABEL[p.relation]})
                </option>
              ))}
            </select>
            <span className="block text-[11px]">Only money paid into that person's own account counts, and only for them.</span>
          </label>

          <label className="block space-y-1 text-xs text-gray-500 dark:text-gray-400">
            How it was sent
            <select value={route} onChange={(e) => setRoute(e.target.value)} className="input">
              <option value="">Not set</option>
              {Object.entries(ROUTES).map(([key, r]) => (
                <option key={key} value={key}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
          {routeInfo({ route }).warning && (
            <p className="flex gap-1.5 text-[11px] text-amber-800 dark:text-amber-300">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" /> {routeInfo({ route }).warning}
            </p>
          )}
          {needsConfirm && (
            <div className="space-y-2 rounded-xl border border-gray-200 p-3 dark:border-white/10">
              <Tick checked={confirmed} onChange={setConfirmed}>
                Tax office confirmed this route counts
              </Tick>
              {confirmed && (
                <>
                  <label className="block space-y-1 text-xs text-gray-500 dark:text-gray-400">
                    Date confirmed
                    <input type="date" value={confirmedOn} onChange={(e) => setConfirmedOn(e.target.value)} className="input" />
                  </label>
                  <label className="block space-y-1 text-xs text-gray-500 dark:text-gray-400">
                    Note (who, which office, what they said)
                    <textarea value={confirmedNote} onChange={(e) => setConfirmedNote(e.target.value)} rows={2} maxLength={300} className="input" />
                  </label>
                </>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1 text-xs text-gray-500 dark:text-gray-400">
              Purpose
              <select value={purpose} onChange={(e) => setPurpose(e.target.value)} className="input">
                <option value="living">Living costs</option>
                <option value="education">Education</option>
              </select>
            </label>
            <label className="block space-y-1 text-xs text-gray-500 dark:text-gray-400">
              Received on
              <input type="date" value={receivedOn} onChange={(e) => setReceivedOn(e.target.value)} className="input" />
            </label>
          </div>

          <DocSlot
            label="Remittance receipt"
            value={transfer.receiptFileId}
            link={{ transfer: transfer.id, field: 'receiptFileId' }}
            kind="receipt"
            personId={personId || null}
            year={year}
            header={header(transfer.receiptFileId)}
          />
          {transfer.receiptFileId && (
            <fieldset className="space-y-1.5">
              <legend className="mb-1 text-xs text-gray-500 dark:text-gray-400">The receipt shows</legend>
              {RECEIPT_CHECKS.map(([key, label]) => (
                <Tick key={key} checked={checks[key] === true} onChange={(v) => setChecks((c) => ({ ...c, [key]: v }))}>
                  {label}
                </Tick>
              ))}
              {fee > 0 && (
                <Tick checked={feeOnReceipt} onChange={setFeeOnReceipt}>
                  the fee of {yen(fee)} (only then does the fee count)
                </Tick>
              )}
            </fieldset>
          )}
          <DocSlot
            label="Receipt translation"
            value={transfer.translationFileId}
            link={{ transfer: transfer.id, field: 'translationFileId' }}
            kind="translation"
            personId={personId || null}
            year={year}
            header={header(transfer.translationFileId)}
          />
        </>
      )}

      <p
        className={`rounded-xl px-3 py-2 text-xs font-semibold ${
          preview.counts ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-gray-100 text-gray-600 dark:bg-neutral-800 dark:text-gray-300'
        }`}
      >
        {preview.counts ? `Counts ${yen(preview.amount)} for ${person?.nickname} in ${year}` : `Does not count: ${ignore ? 'not family support' : preview.reason}`}
      </p>
      {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
      <button type="submit" className="btn-primary w-full py-3 text-sm">
        Save
      </button>
    </BottomSheet>
  )
}
