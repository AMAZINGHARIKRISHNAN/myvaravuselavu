import { useEffect, useRef } from 'react'
import { useAuth } from '../context/AuthContext'
import { useSettings } from './useSettings'
import { useCollection } from './useCollection'
import { useToast } from '../context/ToastContext'
import { queueOps } from '../lib/firestore'
import { formatJPY } from '../lib/format'
import { EDENRED_MONTHLY, edenredCreditDue, edenredCreditOps } from '../lib/wallet'

// The company's ¥10,000 Edenred credit, added on the first app open on or
// after the 16th.
//
// This used to live inside a component that was later dropped from the
// Dashboard for duplicating the Accounts card. Nothing noticed, because the
// effect had no output of its own — so the credit simply stopped happening and
// the card sat empty. It is a hook now so it belongs to no particular screen,
// and the rule it follows is a tested function rather than a condition buried
// in JSX.
//
// Written ONCE per month. The credit and the month marker both land on the
// phone at once, without waiting for the server — the marker used to be saved
// only after the server confirmed the credit, so every launch on a weak signal
// wrote the credit again, undoing any edit or deletion of it. And a credit
// that is already there is never rewritten.
export function useEdenredCredit() {
  const { user } = useAuth()
  const { settings, save } = useSettings()
  const { toast } = useToast()
  // Shared with the Accounts card, so this opens no extra listener there.
  const recharges = useCollection('pasmoRecharges')
  const monthKey = edenredCreditDue(settings)
  // The month already handled in this session.
  const handled = useRef(null)

  useEffect(() => {
    if (!monthKey || !user || recharges.loading || handled.current === monthKey) return
    handled.current = monthKey
    const ops = edenredCreditOps(monthKey, recharges.data)
    if (ops.length > 0) {
      try {
        queueOps(user.uid, ops, { label: 'Edenred company credit' })
      } catch {
        handled.current = null // try again on the next open
        return
      }
      toast(`🍴 ${formatJPY(EDENRED_MONTHLY.amount)} Edenred credit from company added`)
    }
    // Not awaited: the marker is on the phone the moment this returns. If the
    // server refuses it, the next open retries, and edenredCreditOps will not
    // write the credit a second time.
    try {
      Promise.resolve(save({ edenredLastCredit: monthKey })).catch(() => {})
    } catch {
      // Retried on the next open.
    }
  }, [monthKey, user, recharges.loading, recharges.data, save, toast])
}
