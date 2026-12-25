import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useSettings } from '../hooks/useSettings'
import { useToast } from '../context/ToastContext'
import { parseQuickAdd } from '../lib/quickAddLink'
import EntryFlow from '../components/entry/EntryFlow'
import QuickLog from '../components/entry/QuickLog'

// /quick-add, or /quick-add?amount=500&note=lunch&category=Food&payment=Cash
//
// Opened by an iOS Shortcut, Back Tap or Siri. Without an amount it shows the
// one-screen quick log, so the Shortcut can be a single "Open URL". With an
// amount it opens the normal entry form already filled in. Either way saving
// needs one tap on Save, so loading this page can never write anything, and
// the save is the instant one from the entry form.
//
// Saving or cancelling replaces this page with Home, so the back button does
// not reopen the form.
export default function QuickAddLink() {
  const { search } = useLocation()
  const navigate = useNavigate()
  const { toast } = useToast()
  const { settings, loading } = useSettings()
  const accounts = settings?.accounts
  const [manual, setManual] = useState(false)

  // Payment methods include your own accounts, so wait for settings before
  // deciding whether one in the link is real.
  const parsed = useMemo(
    () => (loading ? null : parseQuickAdd(search, { accounts: accounts || [] })),
    [loading, search, accounts]
  )

  // Ignored values are explained in a toast, since the form covers the page.
  // The ref keeps it to one toast per link.
  const told = useRef(null)
  useEffect(() => {
    if (!parsed || told.current === search) return
    told.current = search
    parsed.problems.forEach((p) => toast(p))
  }, [parsed, search, toast])

  const home = () => navigate('/', { replace: true })

  if (!parsed) return null

  if (parsed.error && !manual) {
    return (
      <div role="alert" className="card mx-auto max-w-lg space-y-3 p-4">
        <p className="text-sm font-semibold text-gray-900 dark:text-gray-100">That quick-add link could not be used</p>
        <p className="text-sm text-gray-600 dark:text-gray-400">{parsed.error}</p>
        <div className="flex gap-2">
          <button type="button" onClick={() => setManual(true)} className="btn-primary min-h-11 flex-1 py-2 text-sm">
            Enter it by hand
          </button>
          <button
            type="button"
            onClick={home}
            className="min-h-11 flex-1 rounded-lg border border-gray-300 py-2 text-sm text-gray-700 dark:border-neutral-700 dark:text-gray-300"
          >
            Go to Home
          </button>
        </div>
      </div>
    )
  }

  // "Enter it by hand" after a refused link: the normal form, empty.
  if (parsed.error) return <EntryFlow onClose={home} onSaved={home} />

  // With an amount, the normal form opens on its confirm step.
  if (parsed.draft.amount) return <EntryFlow initial={parsed.draft} onClose={home} onSaved={home} />

  // Without one, the quick log, keeping any note, category or method given.
  return <QuickLog accounts={accounts || []} initial={parsed.draft} onDone={home} />
}
