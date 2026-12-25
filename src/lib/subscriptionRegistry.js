// One live Firestore listener per key, shared by everyone who asks for it.
//
// Without this, every component that wants the same data opens its own
// onSnapshot: the Dashboard alone had five copies of the settings document and
// two of the recurring list, each with its own network attach and its own share
// of the free plan's read quota. Consumers are ref-counted, so the listener is
// opened by the first one and closed by the last, and a component mounting late
// is handed whatever is already cached without waiting or re-reading.
//
// `subscribe` is a thunk rather than a function of arguments, so the registry
// never has to know what it is subscribing to — collections, a settings
// document and the recurring list all key differently and all share this.

// How long a listener outlives its last consumer.
//
// Dropping it the instant the count hits zero made every navigation a teardown
// and a full rebuild: leaving the Dashboard closed sixteen listeners, and
// coming back reopened all sixteen, re-read every document and flashed a
// skeleton over data the app had held moments earlier. Tab-hopping is the
// normal way this app is used, so the normal case was the expensive one.
//
// Keeping the listener warm for a minute makes going back instant and free —
// the data is already there, already fresh (snapshots keep arriving while it
// idles), and nothing is re-read. A genuine departure still tears down, just
// a minute later.
export const GRACE_MS = 60_000

// A listener that errors is dead — Firestore never calls it again. It used to
// stay filed under its key, so every screen after that was handed the same
// stale data and the same error until the app was reloaded. Now it is reopened:
// after a pause that grows with each failure while someone still wants it, and
// at once when a new consumer asks for it.
export const RETRY_BASE_MS = 2_000
export const RETRY_MAX_MS = 60_000

export function createSharedRegistry({ initialData = null, graceMs = GRACE_MS } = {}) {
  const registry = new Map()

  const emit = (entry) => entry.listeners.forEach((fn) => fn(entry))

  // Opens (or reopens) the entry's listener. Callbacks from an older listener
  // are ignored by generation, so a late event from a dead one can't win.
  const open = (entry) => {
    entry.unsub?.()
    entry.unsub = null
    const generation = ++entry.generation
    const current = () => generation === entry.generation
    let failed = false
    const fail = (error) => {
      if (!current() || failed) return
      failed = true
      entry.error = error
      entry.loading = false
      entry.failures += 1
      entry.unsub?.()
      entry.unsub = null
      emit(entry)
      retryLater(entry)
    }
    let unsub = null
    try {
      unsub = entry.subscribe({
        onData: (data) => {
          if (!current() || failed) return
          entry.data = data
          entry.loading = false
          entry.error = null
          entry.failures = 0
          emit(entry)
        },
        onError: fail,
      })
    } catch (error) {
      fail(error)
    }
    if (failed || !current()) unsub?.()
    else entry.unsub = unsub
  }

  const retryLater = (entry) => {
    if (entry.retryTimer || entry.refs <= 0) return
    const delay = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.max(0, entry.failures - 1))
    entry.retryTimer = setTimeout(() => {
      entry.retryTimer = null
      if (entry.refs > 0 && registry.get(entry.key) === entry) open(entry)
    }, delay)
  }

  const teardown = (key, entry) => {
    if (entry.retryTimer) clearTimeout(entry.retryTimer)
    entry.retryTimer = null
    entry.generation += 1 // anything still in flight is now stale
    entry.unsub?.()
    entry.unsub = null
    // Only if this exact entry is still the one filed under the key — a
    // re-acquire during the grace period replaces it, and closing that would
    // kill a listener someone is actively using.
    if (registry.get(key) === entry) registry.delete(key)
  }

  function acquire(key, subscribe, onState) {
    let entry = registry.get(key)
    let needsOpen = false
    if (entry?.closeTimer) {
      // Reclaimed inside the grace window: cancel the teardown and reuse
      // everything — no network attach, no loading state, no re-read.
      clearTimeout(entry.closeTimer)
      entry.closeTimer = null
    }
    if (!entry) {
      entry = {
        key,
        subscribe,
        data: initialData,
        loading: true,
        error: null,
        failures: 0,
        generation: 0,
        refs: 0,
        listeners: new Set(),
        unsub: null,
        closeTimer: null,
        retryTimer: null,
      }
      registry.set(key, entry)
      needsOpen = true
    } else if (entry.error && !entry.unsub) {
      // A dead listener: someone new wants it, so try again now rather than
      // handing over the old error.
      if (entry.retryTimer) clearTimeout(entry.retryTimer)
      entry.retryTimer = null
      entry.subscribe = subscribe
      needsOpen = true
    }
    // Counted before opening, so a listener that fails at once still has
    // someone to retry for.
    entry.refs += 1
    if (needsOpen) open(entry)
    entry.listeners.add(onState)
    onState(entry) // hand over whatever is cached right now

    let released = false
    return () => {
      // Guard against a double release: React can run a cleanup twice in
      // StrictMode, and decrementing past zero would close a listener that
      // other components are still using.
      if (released) return
      released = true
      entry.listeners.delete(onState)
      entry.refs -= 1
      if (entry.refs > 0) return
      if (graceMs > 0) {
        entry.closeTimer = setTimeout(() => {
          entry.closeTimer = null
          teardown(key, entry)
        }, graceMs)
      } else {
        teardown(key, entry)
      }
    }
  }

  // Everything, closed now. Sign-out uses this: a listener left running against
  // a signed-out user's documents only produces permission errors.
  function clear() {
    for (const [key, entry] of registry) {
      if (entry.closeTimer) clearTimeout(entry.closeTimer)
      teardown(key, entry)
    }
    registry.clear()
  }

  return { acquire, clear, size: () => registry.size }
}
