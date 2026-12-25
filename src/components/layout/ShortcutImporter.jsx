import { useEffect, useRef } from 'react'
import { useAuth } from '../../context/AuthContext'
import { useSettings } from '../../hooks/useSettings'
import { useToast } from '../../context/ToastContext'
import { queueOps, subscribeToShortcutInbox } from '../../lib/firestore'
import { importOps } from '../../lib/shortcutInbox'
import { formatByCountry } from '../../lib/format'

// Turns entries the iPhone Shortcut sent into normal expenses, whenever the
// app is open. Renders nothing.
//
// Only listens once a Shortcut key exists, so nobody who never set one up pays
// for the listener. Each entry is imported in one commit with a fixed expense
// id, so a second device doing the same at the same moment cannot double it.
export default function ShortcutImporter() {
  const { user } = useAuth()
  const { settings } = useSettings()
  const { toast } = useToast()
  const hasKey = Boolean(settings?.shortcutKey)
  const accountsRef = useRef([])
  accountsRef.current = settings?.accounts || []
  // Entries already handed over in this session. The delete removes them from
  // the inbox almost at once, but a snapshot can arrive before that.
  const done = useRef(new Set())

  useEffect(() => {
    if (!user || !hasKey) return undefined
    return subscribeToShortcutInbox(user.uid, {
      onData: (entries) => {
        const fresh = entries.filter((e) => !done.current.has(e.id))
        if (fresh.length === 0) return
        for (const entry of fresh) {
          done.current.add(entry.id)
          const ops = importOps(entry, accountsRef.current)
          const { amount, country } = ops[0].data
          queueOps(user.uid, ops, { label: `${formatByCountry(amount, country)} from Shortcut` })
        }
        toast(
          `⚡ ${fresh.length} Shortcut ${fresh.length === 1 ? 'entry' : 'entries'} added · set the category in History`
        )
      },
      onError: () => {},
    })
  }, [user, hasKey, toast])

  return null
}
