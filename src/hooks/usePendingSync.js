import { useSyncExternalStore } from 'react'
import { pendingIdsFor, subscribePending } from '../lib/syncStatus'
import { outboxItems, subscribeOutbox } from '../lib/outbox'

// Ids in one collection that Firebase still has to upload.
export function usePendingIds(name) {
  return useSyncExternalStore(subscribePending, () => pendingIdsFor(name))
}

// Every save this phone has not had confirmed, waiting or refused.
export function useOutbox() {
  return useSyncExternalStore(subscribeOutbox, outboxItems)
}
