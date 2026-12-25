import { useEffect } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useOutbox } from '../../hooks/usePendingSync'
import { confirmEarlierSaves, sendQueued } from '../../lib/firestore'
import { removeItem } from '../../lib/outbox'

// Saves this phone has made but the server has not confirmed.
//
// Waiting saves are only counted: they are safe on the phone and Firebase
// uploads them by itself. A refused save is different. Firebase has already
// taken it back out, so it is listed with the reason and two choices. "Try
// again" sends the same entry with the same id, which puts it back without a
// duplicate. "Discard" drops it for good.
export default function SyncStatus() {
  const { user } = useAuth()
  const items = useOutbox()

  useEffect(() => {
    if (!user) return
    confirmEarlierSaves(user.uid).catch(() => {})
  }, [user])

  const mine = items.filter((i) => i.uid === user?.uid)
  const waiting = mine.filter((i) => i.status === 'pending')
  const failed = mine.filter((i) => i.status === 'failed')
  if (waiting.length === 0 && failed.length === 0) return null

  return (
    <div className="sticky top-[57px] z-30 space-y-2 px-4 pt-2 lg:top-3">
      {waiting.length > 0 && (
        <div role="status" className="flex justify-center">
          <span className="rounded-full bg-sky-100 px-3 py-1.5 text-xs font-medium text-sky-800 shadow-sm dark:bg-sky-500/15 dark:text-sky-300">
            ⏳ {waiting.length} {waiting.length === 1 ? 'save' : 'saves'} waiting to sync
          </span>
        </div>
      )}
      {failed.map((item) => (
        <div
          key={item.key}
          role="alert"
          className="card mx-auto max-w-lg border border-red-300 p-3 dark:border-red-500/40"
        >
          <p className="text-sm font-semibold text-red-700 dark:text-red-400">Not saved: {item.label}</p>
          <p className="mt-0.5 text-xs text-gray-600 dark:text-gray-400">{item.error}</p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={() => sendQueued(item.key)}
              className="btn-primary min-h-11 flex-1 py-2 text-sm"
            >
              Try again
            </button>
            <button
              type="button"
              onClick={() => removeItem(item.key)}
              className="min-h-11 flex-1 rounded-lg border border-gray-300 py-2 text-sm text-gray-700 dark:border-neutral-700 dark:text-gray-300"
            >
              Discard
            </button>
          </div>
        </div>
      ))}
    </div>
  )
}
