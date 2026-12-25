import { formatPercent } from '../../lib/format'

// The month as an arc reactor: the ring is this month's income, split into what
// was spent, what was sent home and what was kept. The kept part is the part
// that lights up.
//
// pathLength is 100, so every length below is simply a percentage.
const GAP = 1.6

function Arc({ from, share, color, glow }) {
  const length = share * 100 - GAP
  if (length <= 0) return null
  return (
    <circle
      cx="60"
      cy="60"
      r="51"
      pathLength="100"
      fill="none"
      stroke={color}
      strokeWidth="8"
      strokeDasharray={`${length} ${100 - length}`}
      strokeDashoffset={-(from * 100 + GAP / 2)}
      className={glow ? 'reactor-lit' : undefined}
    />
  )
}

export default function ReactorGauge({ split, rate }) {
  const known = Number.isFinite(rate)
  const percent = Math.round((known ? rate : 0) * 100)
  return (
    <div
      className="relative h-[7.25rem] w-[7.25rem] shrink-0"
      role="img"
      aria-label={
        split
          ? `Of income: ${formatPercent(split.spent)} spent, ${formatPercent(split.sent)} sent home, ${formatPercent(split.kept)} kept`
          : 'No income logged yet'
      }
    >
      <span aria-hidden="true" className={`reactor-core ${split?.kept > 0 ? 'reactor-core-lit' : ''}`} />
      <svg viewBox="0 0 120 120" aria-hidden="true" className="absolute inset-0 -rotate-90">
        <circle cx="60" cy="60" r="51" fill="none" stroke="rgb(0 0 0 / 0.35)" strokeWidth="8" />
        {split && (
          <>
            <Arc from={0} share={split.spent} color="#ffb3b8" />
            <Arc from={split.spent} share={split.sent} color="var(--color-indigo-300)" />
            <Arc from={split.spent + split.sent} share={split.kept} color="var(--color-arc)" glow />
          </>
        )}
        {/* The coils: ten even blocks round the core. */}
        <circle
          cx="60"
          cy="60"
          r="40"
          pathLength="100"
          fill="none"
          stroke="rgb(127 231 255 / 0.4)"
          strokeWidth="4"
          strokeDasharray="7 3"
        />
      </svg>
      <span aria-hidden="true" className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="arc-figure text-xl font-bold leading-none tabular-nums">{known ? `${percent}%` : '–'}</span>
        <span className="mt-1 text-[10px] font-medium leading-none text-white/75">
          {known && percent < 0 ? 'over' : 'kept'}
        </span>
      </span>
    </div>
  )
}
