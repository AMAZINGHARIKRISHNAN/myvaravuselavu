import { useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useSettings } from '../../hooks/useSettings'
import { useToast } from '../../context/ToastContext'
import { makeShortcutKey, shortcutSetup } from '../../lib/shortcutInbox'

// Settings card for the iPhone Shortcut that logs without opening the app.
//
// Making a key saves it to your settings, which is what the database rules
// compare against. Making a new key stops the old Shortcut from working, and
// turning it off stops every Shortcut.
export default function ShortcutSetup() {
  const { user } = useAuth()
  const { settings, save } = useSettings()
  const { toast } = useToast()
  // Briefly true while a change is handed over, as a double-tap guard.
  const [busy, setBusy] = useState(false)
  const key = settings?.shortcutKey || null

  // The key lands on the phone at once and this card updates from it; only
  // the server's answer comes later. Waiting for that answer kept every button
  // here disabled — offline, until the connection came back.
  const setKey = (value, message) => {
    setBusy(true)
    Promise.resolve()
      .then(() => save({ shortcutKey: value }))
      .catch(() => toast('Could not save the key. Check your connection.'))
    toast(message)
    setTimeout(() => setBusy(false), 600)
  }

  const copy = async (text, what) => {
    try {
      await navigator.clipboard.writeText(text)
      toast(`✓ ${what} copied`)
    } catch {
      toast('Copy did not work here. Long-press the text to copy it.')
    }
  }

  if (!key) {
    return (
      <div className="space-y-3 text-sm text-gray-700 dark:text-gray-300">
        <p>
          Log an expense from an iPhone Shortcut without opening the app: amount, product and payment mode.
          It arrives as an expense under Other, and you set the category later in History.
        </p>
        <button
          type="button"
          disabled={busy}
          onClick={() => setKey(makeShortcutKey(), '✓ Shortcut key made')}
          className="btn-primary min-h-11 w-full py-2 text-sm"
        >
          Set up the iPhone Shortcut
        </button>
      </div>
    )
  }

  const { url, body } = shortcutSetup({
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
    uid: user?.uid,
    key,
  })

  const box = 'block w-full break-all rounded-lg bg-gray-100 p-2 font-mono text-[11px] text-gray-800 select-all dark:bg-neutral-800 dark:text-gray-200'
  const copyBtn = 'min-h-11 rounded-lg border border-gray-300 px-3 py-2 text-xs font-medium text-gray-700 dark:border-neutral-700 dark:text-gray-300'

  return (
    <div className="space-y-4 text-sm text-gray-700 dark:text-gray-300">
      <ol className="list-decimal space-y-1.5 pl-5">
        <li>In Shortcuts, add <b>Ask for Input</b>, type <b>Number</b>, prompt “Amount?”.</li>
        <li>Add <b>Ask for Input</b>, type <b>Text</b>, prompt “Product?”.</li>
        <li>Add <b>Ask for Input</b>, type <b>Text</b>, prompt “Paid with?”.</li>
        <li>
          Add a <b>Text</b> action and paste the text below. Replace <b>AMOUNT</b>, <b>PRODUCT</b> and{' '}
          <b>PAYMENT</b> with the three answers, and <b>DATE</b> with <b>Current Date</b> set to ISO 8601
          with time.
        </li>
        <li>
          Add <b>Get Contents of URL</b> and paste the address below. Set Method to <b>POST</b>, add a header{' '}
          <b>Content-Type</b> = <b>application/json</b>, and set Request Body to <b>File</b> with the Text.
        </li>
      </ol>

      <div className="space-y-1.5">
        <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Address</p>
        <code className={box}>{url}</code>
        <button type="button" onClick={() => copy(url, 'Address')} className={copyBtn}>
          Copy address
        </button>
      </div>

      <div className="space-y-1.5">
        <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Text</p>
        <code className={box}>{body}</code>
        <button type="button" onClick={() => copy(body, 'Text')} className={copyBtn}>
          Copy text
        </button>
      </div>

      <p className="text-xs text-gray-500 dark:text-gray-400">
        The text holds your private key. Keep it in your own Shortcut only. Payment can be typed short, like
        “rakuten” or “cash”; if it matches none of your methods it is kept as typed and marked in History.
      </p>

      <div className="flex gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            if (window.confirm('Make a new key? Your current Shortcut will stop working until you paste the new text.')) {
              setKey(makeShortcutKey(), '✓ New key made · update your Shortcut')
            }
          }}
          className={`${copyBtn} flex-1`}
        >
          Make a new key
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            if (window.confirm('Turn off the Shortcut? Entries it sends will be refused.')) {
              setKey(null, 'Shortcut turned off')
            }
          }}
          className={`${copyBtn} flex-1`}
        >
          Turn off
        </button>
      </div>
    </div>
  )
}
