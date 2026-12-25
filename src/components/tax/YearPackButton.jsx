import { useState } from 'react'
import { FileArchive, Loader2 } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { downloadBlob } from '../../lib/tax/download'
import { openTaxFile } from '../../lib/tax/taxActions'
import { sessionKey } from '../../lib/tax/taxSession'
import { packFileIds, yearPackEntries } from '../../lib/tax/yearPack'
import { zipBlob } from '../../lib/tax/zip'

// One ZIP for the year, to give to the company: a summary page and every
// document behind a claim. Documents are decrypted on the phone, one at a
// time, and kept in memory only until the ZIP is handed over.
//   year   the tax year
//   cards  [{ person, status, yearTransfers, plans }] as the Family tab makes them
//   files  the taxFiles records
export default function YearPackButton({ year, cards, files }) {
  const { user } = useAuth()
  const { toast } = useToast()
  const [step, setStep] = useState('')

  const make = async () => {
    if (step) return
    try {
      const headers = new Map(files.map((f) => [f.id, f]))
      const ids = packFileIds({ year, cards })
      const found = ids.filter((id) => headers.has(id))
      const fileBytes = new Map()
      for (const [i, id] of found.entries()) {
        setStep(`Opening document ${i + 1} of ${found.length}…`)
        const file = await openTaxFile(user.uid, headers.get(id), sessionKey())
        fileBytes.set(id, { bytes: file.bytes, mime: file.mime })
      }
      setStep('Making the ZIP…')
      const entries = yearPackEntries({ year, cards, files, fileBytes })
      downloadBlob(zipBlob(entries), `tax-pack-${year}.zip`)
      const lost = ids.length - found.length
      const count = entries.length - 1
      toast(
        `✓ Year-end pack for ${year} downloaded: summary and ${count} document${count === 1 ? '' : 's'}.` +
          (lost ? ` ${lost} linked document${lost === 1 ? ' was' : 's were'} not found.` : '')
      )
    } catch (err) {
      toast(`⚠️ Could not make the pack. ${err?.message || 'Try again.'}`)
    } finally {
      setStep('')
    }
  }

  return (
    <div className="space-y-1.5">
      <button
        type="button"
        onClick={make}
        disabled={Boolean(step) || cards.length === 0}
        className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-gray-200 px-3 text-sm font-semibold text-gray-800 disabled:opacity-50 dark:bg-neutral-800 dark:text-gray-200"
      >
        {step ? <Loader2 size={15} className="animate-spin" /> : <FileArchive size={15} />}
        <span aria-live="polite">{step || `Year-end pack ${year}`}</span>
      </button>
      <p className="text-[11px] text-gray-500 dark:text-gray-400">
        A ZIP for your company: a summary and your documents. Bank details are not included. Documents go in as uploaded and the ZIP is not encrypted.
      </p>
    </div>
  )
}
