// Which records Firebase says are still waiting to upload.
//
// The live collection listener reports Firestore's own pending-writes flag
// here, per collection. Rows read it to show "waiting to sync", and the mark
// disappears when the server confirms the write.

const EMPTY = new Set()
const pending = new Map() // collection name -> Set of record ids
const listeners = new Set()

const sameSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x))

export function setPendingIds(name, ids) {
  const next = ids.length ? new Set(ids) : EMPTY
  if (sameSet(next, pending.get(name) || EMPTY)) return
  if (next === EMPTY) pending.delete(name)
  else pending.set(name, next)
  listeners.forEach((fn) => fn())
}

export const pendingIdsFor = (name) => pending.get(name) || EMPTY

export function subscribePending(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
