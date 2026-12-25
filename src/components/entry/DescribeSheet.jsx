import { useMemo, useState } from 'react'
import { Mic, Sparkles } from 'lucide-react'
import { useSettings } from '../../hooks/useSettings'
import { useCollection } from '../../hooks/useCollection'
import { useSpeechRecognition } from '../../hooks/useSpeechRecognition'
import { ask, unavailableReason } from '../../lib/ai'
import { buildPrompt, validateDraft, vocabulary } from '../../lib/storyIntake'
import BottomSheet from '../ui/BottomSheet'
import StoryDraft from './StoryDraft'

const EXAMPLE = 'Lunch 1200 at Saizeriya with Rakuten card, and 3400 groceries at Aeon yesterday in cash'

// Conversational entry: describe what happened in a sentence or two, Gemini
// turns it into records, and nothing is written until you have checked them.
// The model only proposes; storyIntake validates every field against the
// app's own lists, and anything it would have to guess comes back as a question.
export default function DescribeSheet({ onClose }) {
  const { settings } = useSettings()
  const journeys = useCollection('trips')
  const [text, setText] = useState('')
  const [draft, setDraft] = useState(null)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState('')

  const accounts = useMemo(() => settings?.accounts || [], [settings?.accounts])
  const vocab = useMemo(
    () => ({ ...vocabulary({ accounts, trips: journeys.data }), accountList: accounts }),
    [accounts, journeys.data]
  )

  const { supported: voiceInput, listening, start } = useSpeechRecognition({
    onResult: (heard) => setText((t) => (t.trim() ? `${t.trim()} ${heard}` : heard)),
  })

  const read = async (e) => {
    e?.preventDefault()
    const story = text.trim()
    if (!story || reading) return
    const blocked = unavailableReason('entry')
    if (blocked) {
      setError(blocked)
      return
    }
    setError('')
    setReading(true)
    try {
      const reply = await ask(buildPrompt(story, vocab), { json: true, feature: 'entry' })
      const parsed = validateDraft(reply, vocab)
      if (parsed.records.length === 0) {
        setError('No amounts found in that. Mention what it cost, for example "coffee 450".')
        return
      }
      setDraft(parsed)
    } catch (err) {
      // Say what went wrong: a busy model, a blocked key and being offline all
      // need different things from the person holding the phone.
      const why = String(err?.message || '').replace(/^ai:\s*/, '')
      setError(`Could not read that${why ? ` (${why})` : ''}. Try again, or use the normal form.`)
    } finally {
      setReading(false)
    }
  }

  return (
    <BottomSheet onClose={onClose} title="Describe it">
      {!draft ? (
        <form onSubmit={read} className="space-y-3">
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Say what you spent or received in your own words. Gemini fills in the entries and asks
            about anything it is unsure of. Nothing is saved until you check it.
          </p>
          <div className="relative">
            <textarea
              aria-label="What happened"
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={4}
              maxLength={1000}
              placeholder={listening ? 'Listening…' : EXAMPLE}
              className="input w-full resize-none pr-12"
            />
            {voiceInput && (
              <button
                type="button"
                onClick={start}
                aria-label={listening ? 'Listening' : 'Speak instead'}
                className={`absolute bottom-2 right-2 flex h-9 w-9 items-center justify-center rounded-full ${
                  listening ? 'animate-pulse bg-indigo-500 text-white' : 'bg-white/10 text-gray-300'
                }`}
              >
                <Mic size={18} aria-hidden="true" />
              </button>
            )}
          </div>
          {error && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={!text.trim() || reading}
            className="btn-primary flex w-full items-center justify-center gap-2 py-3 text-sm disabled:opacity-50"
          >
            <Sparkles size={16} aria-hidden="true" />
            {reading ? 'Reading…' : 'Read it'}
          </button>
          <p className="text-[11px] text-gray-500">
            Sends this text and your account names to Google Gemini. No balances or past records.
          </p>
        </form>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-gray-700 dark:text-gray-200">
            That reads as {draft.records.length} record{draft.records.length === 1 ? '' : 's'}.
            {draft.questions.length > 0 && ' A few things it would not guess:'}
          </p>
          <StoryDraft draft={draft} setDraft={setDraft} vocab={vocab} onDone={onClose} />
          <button
            type="button"
            onClick={() => setDraft(null)}
            className="w-full py-2 text-xs font-medium text-gray-500 hover:text-gray-300"
          >
            Start over
          </button>
        </div>
      )}
    </BottomSheet>
  )
}
