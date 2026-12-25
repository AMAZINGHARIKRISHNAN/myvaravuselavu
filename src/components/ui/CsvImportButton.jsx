import { useRef, useState } from 'react'
import { importOpChunks, parseCsv } from '../../lib/csv'
import { queueOps } from '../../lib/firestore'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'

// Pass `collection` and the import is written here as outbox commits: it lands
// on the phone at once and uploads in the background, whole chunks at a time,
// instead of waiting on the server. `onImport(records)` is the older path,
// still honoured for screens that have not moved over.
export default function CsvImportButton({ label = '⬆ Import CSV', mapRow, onImport, collection }) {
  const inputRef = useRef(null)
  const [importing, setImporting] = useState(false)
  const { toast } = useToast()
  const uid = useAuth()?.user?.uid

  const handleFile = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setImporting(true)
    try {
      const text = await file.text()
      const records = parseCsv(text).map(mapRow).filter(Boolean)
      if (records.length === 0) {
        toast('No valid rows found in file')
        return
      }
      // There is no dedupe — importing the same file twice doubles every record.
      const ok = window.confirm(
        `Import ${records.length} record${records.length === 1 ? '' : 's'} from "${file.name}"?\n\nNote: importing the same file twice will create duplicates.`
      )
      if (!ok) return
      if (collection) {
        const chunks = importOpChunks(collection, records)
        chunks.forEach((ops, i) =>
          queueOps(uid, ops, {
            label: `CSV import${chunks.length > 1 ? ` ${i + 1}/${chunks.length}` : ''} · ${ops.length} rows`,
          })
        )
      } else {
        await onImport(records)
      }
      toast(`✓ Imported ${records.length} record${records.length === 1 ? '' : 's'}`)
    } catch {
      toast('Could not import CSV — check the file format')
    } finally {
      setImporting(false)
    }
  }

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept=".csv,text/csv"
        aria-label="CSV file to import"
        tabIndex={-1}
        onChange={handleFile}
        className="hidden"
      />
      <button
        type="button"
        disabled={importing}
        onClick={() => inputRef.current?.click()}
        className="btn-ghost w-full py-2 text-xs"
      >
        {importing ? 'Importing…' : label}
      </button>
    </>
  )
}
