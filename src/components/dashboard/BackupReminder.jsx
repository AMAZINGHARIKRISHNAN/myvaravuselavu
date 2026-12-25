import { useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { useCollection } from '../../hooks/useCollection'
import { useSettings } from '../../hooks/useSettings'
import { useToday } from '../../hooks/useToday'
import { backupDue, saveBackupNow } from '../../lib/backup'

const SNOOZE_KEY = 'vs_backup_later'
const SNOOZE_DAYS = 7

const snoozedUntil = () => {
  try {
    return Number(localStorage.getItem(SNOOZE_KEY)) || 0
  } catch {
    return 0
  }
}

// The free plan keeps no copy of your data, so once a month Home asks for one.
export default function BackupReminder() {
  const { user } = useAuth()
  const { toast } = useToast()
  const today = useToday()
  const { settings, loading } = useSettings()
  const expenses = useCollection('expenses')
  const [busy, setBusy] = useState(false)
  const [hidden, setHidden] = useState(() => snoozedUntil() > Date.now())

  if (loading || expenses.loading || hidden || !settings) return null
  const due = backupDue(settings.lastBackupAt, expenses.data.length, today)
  if (!due) return null

  const saveNow = async () => {
    setBusy(true)
    try {
      await saveBackupNow(user.uid)
      setHidden(true)
      toast('✓ Backup saved. Keep the file somewhere safe')
    } catch {
      toast('⚠️ Backup failed. Check your connection')
    }
    setBusy(false)
  }

  const later = () => {
    setHidden(true)
    try {
      localStorage.setItem(SNOOZE_KEY, String(Date.now() + SNOOZE_DAYS * 86400000))
    } catch {
      /* storage unavailable: asked again next time */
    }
  }

  return (
    <section aria-label="Backup reminder" className="card space-y-3 p-4">
      <div className="flex items-start gap-3">
        <span className="icon-tile">
          <ShieldCheck size={16} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-white">Time for a backup</h2>
          <p className="text-xs leading-relaxed text-gray-400">
            {due.never ? 'You have not saved a copy of your data yet.' : `Your last backup was ${due.days} days ago.`} It is one
            small file with everything in the app.
          </p>
        </div>
      </div>
      <div className="flex gap-2">
        <button type="button" onClick={later} disabled={busy} className="btn-ghost min-h-11 flex-1 text-sm">
          Later
        </button>
        <button type="button" onClick={saveNow} disabled={busy} className="btn-primary min-h-11 flex-1 text-sm">
          {busy ? 'Saving…' : 'Save backup'}
        </button>
      </div>
    </section>
  )
}
