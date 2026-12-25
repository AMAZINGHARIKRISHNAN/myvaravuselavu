import { useEffect, useState } from 'react'
import { Loader2, Send, Keyboard } from 'lucide-react'
import BottomSheet from '../ui/BottomSheet'

// A payslip page with no text in it: a scanned PDF or a photo.
//
// Typing it in is the default. Gemini reads it only if you ask, and only after
// you have seen exactly what would be sent: the picture or the whole PDF, and
// the instructions that go with it. Asked every time, never remembered.
const kb = (bytes) => `${Math.max(1, Math.round(bytes / 1024)).toLocaleString('en-US')} KB`

export default function ScanChoiceSheet({ scan, aiReady, aiOffReason, prompt, onPrepare, onSend, onType, onClose }) {
  const [step, setStep] = useState('choose')
  const [payload, setPayload] = useState(null) // { dataUrl, bytes }
  const [preparing, setPreparing] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState(null)
  const [pdfUrl, setPdfUrl] = useState(null)

  // A preview of the PDF itself, from the file on this phone.
  useEffect(() => {
    if (step !== 'preview' || scan.kind !== 'pdf' || typeof URL.createObjectURL !== 'function') return undefined
    const url = URL.createObjectURL(scan.file)
    setPdfUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [step, scan])

  const prepare = async () => {
    setPreparing(true)
    setError(null)
    try {
      setPayload(await onPrepare(scan))
      setStep('preview')
    } catch (err) {
      setError(err?.message || 'Could not prepare that file.')
    } finally {
      setPreparing(false)
    }
  }

  const send = async () => {
    setSending(true)
    try {
      await onSend(payload)
    } finally {
      setSending(false)
    }
  }

  const what =
    scan.kind === 'photo'
      ? 'A photo has no text the phone can read.'
      : scan.scanned
        ? 'This PDF is a scan: it has no text the phone can read.'
        : 'The phone could not read this PDF layout.'

  return (
    <BottomSheet onClose={onClose} title={step === 'choose' ? 'Type it in, or ask Gemini?' : 'Exactly what goes to Gemini'}>
      {step === 'choose' && (
        <div className="space-y-3">
          <p className="text-sm text-gray-600 dark:text-gray-300">{what} Type the figures in from the slip; nothing leaves your phone.</p>
          <button type="button" onClick={onType} className="btn-primary flex w-full items-center justify-center gap-2 py-3 text-sm">
            <Keyboard size={15} /> Type it in
          </button>
          {aiReady ? (
            <button
              type="button"
              onClick={prepare}
              disabled={preparing}
              className="min-h-11 w-full rounded-xl border border-gray-300 text-sm font-medium text-gray-700 disabled:opacity-50 dark:border-gray-600 dark:text-gray-200"
            >
              {preparing ? <Loader2 size={15} className="mx-auto animate-spin" /> : 'Let Gemini read it… (see what is sent first)'}
            </button>
          ) : (
            <p className="text-[11px] text-gray-500 dark:text-gray-400">{aiOffReason}</p>
          )}
          {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
        </div>
      )}

      {step === 'preview' && payload && (
        <div className="space-y-3">
          <p className="text-sm text-gray-600 dark:text-gray-300">If you tap Send, these two things go to Google Gemini, and nothing else:</p>
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">
              1. {scan.kind === 'pdf' ? `The whole PDF, exactly as picked: ${scan.file.name || 'payslip.pdf'} (${kb(payload.bytes)})` : `This picture (${kb(payload.bytes)})`}
            </p>
            {scan.kind === 'photo' ? (
              <img src={payload.dataUrl} alt="The picture that would be sent" className="max-h-80 w-full rounded-lg border border-gray-200 object-contain dark:border-gray-700" />
            ) : pdfUrl ? (
              <iframe title="The PDF that would be sent" src={pdfUrl} className="h-80 w-full rounded-lg border border-gray-200 dark:border-gray-700" />
            ) : null}
          </div>
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">2. These instructions</p>
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-gray-100 p-2 text-[10px] leading-snug text-gray-700 dark:bg-gray-800 dark:text-gray-300">{prompt}</pre>
          </div>
          <p className="text-[11px] text-gray-500 dark:text-gray-400">
            Not sent: your name, accounts, other slips or anything else in the app. A payslip shows your employer and
            employee number. On Gemini&apos;s free tier, Google may use what you send to improve its models. The file is
            not stored; only the figures you save are kept.
          </p>
          <button type="button" onClick={send} disabled={sending} className="btn-primary flex w-full items-center justify-center gap-2 py-3 text-sm disabled:opacity-50">
            {sending ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
            {sending ? 'Reading…' : 'Send to Gemini'}
          </button>
          <button type="button" onClick={onType} disabled={sending} className="min-h-11 w-full text-xs font-medium text-gray-500 underline-offset-4 hover:underline dark:text-gray-400">
            No, type it in instead
          </button>
        </div>
      )}
    </BottomSheet>
  )
}
