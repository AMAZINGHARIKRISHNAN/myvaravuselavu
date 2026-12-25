import { useCallback, useRef } from 'react'
import { useAuth } from '../context/AuthContext'
import { queueOps } from '../lib/firestore'

// Saving for entry forms: the form closes as soon as the write is on the phone.
//
//   const save = useQueuedSave()
//   save(ops, { label: '¥500 · Food' })  // -> { ids, done }, or null if busy
//
// `ops` uses the same shape as useBatchOps, so linked records still land in one
// commit. The upload carries on in the background, and a refused write is
// reported by the sync-problems card, not by the form that is now closed.
//
// The ref is the double-tap guard. A `saving` state alone is not enough: two
// taps can land before React re-renders the disabled button. Once a save has
// been handed over, this form instance never sends another, which also covers
// any tap between handing over and the sheet closing.
export function useQueuedSave() {
  const { user } = useAuth()
  const sent = useRef(false)
  return useCallback(
    (ops, { label } = {}) => {
      if (sent.current) return null
      const result = queueOps(user.uid, ops, { label })
      sent.current = true
      return result
    },
    [user]
  )
}
