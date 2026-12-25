import { useRef, useState } from 'react'
import { Camera, Loader2 } from 'lucide-react'
import { useSettings } from '../../hooks/useSettings'
import { useCollection } from '../../hooks/useCollection'
import { aiEnabled, failureText, hasApiKey, isOnline, setAiEnabled } from '../../lib/ai'
import { compressImage } from '../../lib/imageCompress'
import { extractReceipt } from '../../lib/receiptExtract'
import { mergeStoreMemory, storeMemory, storeProfiles } from '../../lib/stores'
import { vocabulary } from '../../lib/storyIntake'
import GeminiKey from '../ai/GeminiKey'

// Photograph a receipt; it fills the form in.
//
// NOTHING IS SAVED HERE. This produces a draft and hands it back; the normal
// entry flow then shows it, the user picks the card and taps save exactly as
// they would for a typed entry. The receipt path has no writer of its own, so
// there is no second way for a record to reach the database.
//
// Two looks: `pill` on Home, which opens the entry sheet with the draft, and
// `block` under the keypad inside it. The first time, it says where the photo
// goes before the camera opens, and asks for the key if there is none.
export default function ReceiptCapture({ onDraft, variant = 'block', className = '' }) {
  const { settings } = useSettings()
  const trips = useCollection('trips')
  const expenses = useCollection('expenses')
  const fileRef = useRef(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [asking, setAsking] = useState(false)
  const [allowed, setAllowed] = useState(() => aiEnabled('receipts'))
  const keyed = hasApiKey()

  // Inside the sheet the keypad is the way in; without a key there is nothing to offer.
  if (variant === 'block' && !keyed) return null

  const start = () => {
    setProblem('')
    if (!keyed || !allowed) {
      setAsking((a) => !a)
      return
    }
    fileRef.current?.click()
  }

  const agree = () => {
    setAiEnabled('receipts', true)
    setAllowed(true)
    setAsking(false)
    fileRef.current?.click() // still inside the tap, so the camera may open
  }

  const handleFile = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = '' // so the same photo can be retried
    if (!file) return
    if (!isOnline()) {
      setProblem('You are offline. Reading a receipt needs the internet.')
      return
    }
    setBusy(true)
    setProblem('')
    try {
      const accounts = settings?.accounts || []
      const stores = mergeStoreMemory(storeProfiles(expenses.data), storeMemory())
      const vocab = { ...vocabulary({ accounts, trips: trips.data }), accountList: accounts, stores }
      // Sharp: the small print on a long receipt is what is being read.
      const image = await compressImage(file, { maxBytes: 1_500_000, sharp: true })
      const draft = await extractReceipt(image, vocab)
      // Refused rather than guessed — an unreadable photo is not a ¥0 expense.
      if (!draft.ok) setProblem('No total could be read. Lay the receipt flat, fit all of it in, and try again, or type it.')
      else onDraft(draft)
    } catch (err) {
      setProblem(failureText(err))
    } finally {
      setBusy(false)
    }
  }

  const label = busy ? 'Reading the receipt…' : variant === 'pill' ? 'Scan receipt' : 'Snap a receipt'
  const Icon = busy ? Loader2 : Camera
  const full = variant === 'pill' ? 'basis-full' : ''

  return (
    <>
      <button
        type="button"
        disabled={busy}
        onClick={start}
        className={
          variant === 'pill'
            ? className
            : 'flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-gray-500/40 py-3 text-sm font-semibold text-indigo-400 transition-transform active:scale-[0.99] disabled:opacity-60 touch-manipulation'
        }
      >
        <Icon size={variant === 'pill' ? 14 : 16} className={busy ? 'animate-spin' : ''} aria-hidden="true" />
        {label}
      </button>
      {asking && !keyed && (
        <div className={full}>
          <GeminiKey />
        </div>
      )}
      {asking && keyed && (
        <div className={`${full} space-y-2 rounded-xl bg-amber-500/10 p-3`}>
          <p className="text-xs leading-relaxed text-amber-300">
            The photo is sent to Google’s Gemini to be read. On its free plan Google may use it to improve its products.
            You check everything before it is saved, and the photo is not kept.
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={() => setAsking(false)} className="btn-ghost min-h-11 flex-1 text-sm">
              Not now
            </button>
            <button type="button" onClick={agree} className="btn-primary min-h-11 flex-1 text-sm">
              OK, take photo
            </button>
          </div>
        </div>
      )}
      {problem && (
        <p role="status" className={`${full} text-center text-xs text-amber-300`}>
          {problem}
        </p>
      )}
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFile}
        aria-label="Receipt photo"
        className="hidden"
      />
    </>
  )
}
