import { useEffect, useMemo, useState } from 'react'
import { useCollection } from '../../hooks/useCollection'
import { useSettings } from '../../hooks/useSettings'
import { transferKind } from '../../lib/money'
import { mergeDeadlines } from '../../lib/tax/deadlines'
import { claimStatus, sentYear } from '../../lib/tax/family'
import { taxSummary } from '../../lib/tax/overview'
import { RELATIONS, openPerson } from '../../lib/tax/taxModel'
import { sessionKey } from '../../lib/tax/taxSession'
import { slipsFrom, yearFigures } from '../../lib/tax/yearFigures'
import { todayInJapan } from './labels'

const byRelation = (a, b) => RELATIONS.indexOf(a.relation) - RELATIONS.indexOf(b.relation) || a.nickname.localeCompare(b.nickname)

// Everything the Tax tab knows about one year, for the sections that only
// read: family status, payslip figures, the tax estimate and the dates.
// Needs an open vault: birth dates are decrypted here, in memory only.
export function useTaxYear(year, rules) {
  const people = useCollection('taxPeople')
  const transfers = useCollection('transfers')
  const files = useCollection('taxFiles')
  const income = useCollection('income')
  const saved = useCollection('taxDeadlines')
  const { settings } = useSettings()
  const [opened, setOpened] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    Promise.all(people.data.map(async (p) => ({ ...(await openPerson(p, sessionKey())), id: p.id })))
      .then((list) => {
        if (!live) return
        setOpened(list.sort(byRelation))
        setError('')
      })
      .catch(() => live && setError('Could not open the family details. Lock the vault and unlock it again.'))
    return () => {
      live = false
    }
  }, [people.data])

  const accounts = settings?.accounts
  const marked = useMemo(
    () => transfers.data.map((t) => (transferKind(t, accounts || []) === 'sent' ? t : { ...t, notFromJapan: true })),
    [transfers.data, accounts]
  )
  const slips = useMemo(() => slipsFrom(income.data), [income.data])
  const figures = useMemo(() => yearFigures(slips, year), [slips, year])
  const today = todayInJapan()
  const deadlines = useMemo(() => mergeDeadlines(year, saved.data, { salaryDay: settings?.salaryDate, today }), [year, saved.data, settings?.salaryDate, today])

  const cards = useMemo(
    () =>
      (opened || []).map((p) => ({
        person: p,
        status: rules ? claimStatus(p, marked, year, rules) : null,
        yearTransfers: marked.filter((t) => t.taxPersonId === p.id && sentYear(t) === year),
      })),
    [opened, marked, year, rules]
  )
  const toReview = useMemo(() => {
    const ids = new Set((opened || []).map((p) => p.id))
    return marked.filter((t) => !t.notFromJapan && sentYear(t) === year && !t.taxIgnore && !ids.has(t.taxPersonId))
  }, [opened, marked, year])
  const summary = useMemo(() => (rules ? taxSummary({ year, figures, cards }) : { ok: false, reason: 'rules' }), [rules, year, figures, cards])

  return {
    loading: people.loading || transfers.loading || income.loading || (opened === null && !error),
    error,
    cards,
    toReview,
    files: files.data,
    slips,
    figures,
    deadlines,
    today,
    summary,
    settings,
  }
}
