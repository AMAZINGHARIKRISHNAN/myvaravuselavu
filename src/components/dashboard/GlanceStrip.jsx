import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { Hourglass, NotebookPen } from 'lucide-react'
import { useCollection } from '../../hooks/useCollection'
import { formatJPY } from '../../lib/format'

// Compact reminders for pending shopping refunds and open notes. Card balances
// are shown in Wallet and Commute, rather than repeated in a Home banner.

function Chip({ to, Icon, value, label, tone = 'plain' }) {
  const tones = {
    plain: 'text-gray-900 dark:text-gray-100',
    warn: 'text-amber-600 dark:text-amber-400',
  }
  return (
    <Link
      to={to}
      className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-2.5 py-2 transition-transform active:scale-[0.98] touch-manipulation hover:bg-gray-100/60 dark:hover:bg-white/5"
    >
      <span className="icon-tile h-8 w-8">
        <Icon size={14} aria-hidden="true" />
      </span>
      <span className="min-w-0">
        <span className={`block text-sm font-semibold tabular-nums ${tones[tone]}`}>{value}</span>
        <span className="block truncate text-[11px] text-gray-500 dark:text-gray-400">{label}</span>
      </span>
    </Link>
  )
}

export default function GlanceStrip() {
  const orders = useCollection('onlineOrders')
  const notes = useCollection('notes')

  // Money a seller owes back that has not arrived — the thing worth chasing.
  const pendingRefunds = useMemo(
    () =>
      orders.data.reduce(
        (s, o) => s + (o.status === 'returned' && o.refundStatus === 'pending' ? o.refundMoney || 0 : 0),
        0
      ),
    [orders.data]
  )

  const openNotes = useMemo(() => notes.data.filter((n) => !n.done), [notes.data])
  // Pinned wins, else the newest — the same rule the old card used.
  const topNote = openNotes.find((n) => n.pinned) || openNotes[0]

  const chips = []
  if (pendingRefunds > 0) {
    chips.push(
      <Chip
        key="refund"
        to="/shopping"
        Icon={Hourglass}
        value={formatJPY(pendingRefunds)}
        label="refund on the way"
        tone="warn"
      />
    )
  }
  if (openNotes.length > 0) {
    chips.push(
      <Chip
        key="notes"
        to="/notes"
        Icon={NotebookPen}
        value={`${openNotes.length} note${openNotes.length === 1 ? '' : 's'}`}
        label={topNote ? topNote.text : 'open'}
      />
    )
  }

  if (chips.length === 0) return null

  return (
    <div className="card flex flex-wrap items-stretch gap-1 p-1.5">{chips}</div>
  )
}
