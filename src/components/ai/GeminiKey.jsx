import { useState } from 'react'
import { KeyRound } from 'lucide-react'
import { useToast } from '../../context/ToastContext'
import { useSettings } from '../../hooks/useSettings'
import { looksLikeKey, setApiKey } from '../../lib/aiKey'

// Where the Gemini key is pasted, once, for all your devices.
export default function GeminiKey() {
  const { settings, loading, save } = useSettings()
  const { toast } = useToast()
  const [editing, setEditing] = useState(false)
  const [typed, setTyped] = useState('')
  if (loading || !settings) return null

  const saved = settings.geminiKey
  const store = (key, message) => {
    setApiKey(key)
    setTyped('')
    setEditing(false)
    toast(message)
    Promise.resolve()
      .then(() => save({ geminiKey: key || null }))
      .catch(() => toast('⚠️ Could not save the key. Try again.'))
  }

  if (saved && !editing) {
    return (
      <div className="flex items-center gap-2 rounded-xl bg-white/[0.04] px-3 py-2">
        <KeyRound size={14} className="shrink-0 text-indigo-300" aria-hidden="true" />
        <p className="min-w-0 flex-1 text-xs text-gray-300">Gemini key saved, ends in {saved.slice(-4)}</p>
        <button type="button" onClick={() => setEditing(true)} className="min-h-11 px-2 text-xs font-semibold text-indigo-300">
          Change
        </button>
        <button type="button" onClick={() => store('', 'Gemini key removed')} className="min-h-11 px-2 text-xs font-semibold text-gray-400">
          Remove
        </button>
      </div>
    )
  }

  const usable = looksLikeKey(typed)
  return (
    <form
      className="space-y-2 rounded-xl bg-white/[0.04] p-3"
      onSubmit={(e) => {
        e.preventDefault()
        if (usable) store(typed.trim(), '✓ Gemini key saved')
      }}
    >
      <label htmlFor="gemini-key" className="block text-xs leading-relaxed text-gray-300">
        Paste your Gemini key here once. It is kept in your own account, which only you can open, and works on all your
        devices.{' '}
        <a href="https://aistudio.google.com/api-keys" target="_blank" rel="noreferrer" className="font-semibold text-indigo-300 underline">
          Get a free key
        </a>
      </label>
      <div className="flex gap-2">
        <input
          id="gemini-key"
          className="input min-w-0 flex-1"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder="Gemini key"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
        />
        <button type="submit" disabled={!usable} className="btn-primary min-h-11 shrink-0 px-4 text-sm">
          Save
        </button>
      </div>
      {typed.trim() && !usable && <p className="text-xs text-amber-300">That does not look like a whole key. Copy it again.</p>}
    </form>
  )
}
