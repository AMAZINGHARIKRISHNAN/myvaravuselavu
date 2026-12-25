import { useEffect, useRef, useState } from 'react'
import { useToast } from '../context/ToastContext'

export function useUndoableDelete(remove, label) {
  const { toast, dismiss } = useToast()
  const [pendingIds, setPendingIds] = useState(() => new Set())
  
  // Keep mutable references for the unmount and beforeunload handlers.
  // `removeRef` is refreshed in an effect rather than during render — React
  // only promises a render's work is real once it has committed, and this ref
  // is read from teardown handlers that must never call a stale writer.
  const pendingRef = useRef(new Set())
  const removeRef = useRef(remove)
  useEffect(() => {
    removeRef.current = remove
  })
  // The Undo toast for each pending id, so a delete that has already gone
  // through can take its toast with it.
  const toastIds = useRef(new Map())

  const clearPending = (id) => {
    pendingRef.current.delete(id)
    toastIds.current.delete(id)
    setPendingIds(new Set(pendingRef.current))
  }

  // Runs the delete without waiting for the server. A refusal used to be an
  // unhandled rejection: the row came back with no word about why.
  const runRemove = (id) => {
    let result
    try {
      result = removeRef.current(id)
    } catch (e) {
      result = Promise.reject(e)
    }
    Promise.resolve(result).catch(() => toast(`⚠️ Couldn't delete ${label.toLowerCase()} — it's still there`))
  }

  // Effect to handle beforeunload (tab close/refresh) and unmount
  useEffect(() => {
    const flushDeletes = () => {
      // Execute any remaining deletes immediately, and take their Undo toasts
      // down: leaving the screen used to delete the record but keep offering
      // an Undo that could no longer bring it back.
      pendingRef.current.forEach((id) => {
        const toastId = toastIds.current.get(id)
        if (toastId !== undefined) dismiss(toastId)
        runRemove(id)
      })
      pendingRef.current.clear()
      toastIds.current.clear()
    }

    // iOS Safari — including the installed PWA — frequently never fires
    // `beforeunload`; `pagehide` is the one teardown event it does deliver, so
    // both are wired up and flushDeletes() is written to be idempotent.
    window.addEventListener('beforeunload', flushDeletes)
    window.addEventListener('pagehide', flushDeletes)

    return () => {
      window.removeEventListener('beforeunload', flushDeletes)
      window.removeEventListener('pagehide', flushDeletes)
      flushDeletes()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const requestDelete = (id) => {
    pendingRef.current.add(id)
    setPendingIds(new Set(pendingRef.current))

    const toastId = toast(`${label} deleted`, {
      actionLabel: 'Undo',
      onAction: () => clearPending(id),
      onExpire: () => {
        if (pendingRef.current.has(id)) {
          runRemove(id)
          clearPending(id)
        }
      },
    })
    toastIds.current.set(id, toastId)
  }

  return { pendingIds, requestDelete }
}
