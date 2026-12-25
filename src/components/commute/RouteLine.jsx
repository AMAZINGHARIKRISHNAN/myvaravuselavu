// A route drawn the way a train app draws it: where you start, each change,
// where you get off.
export default function RouteLine({ stops }) {
  if (!stops?.length) return null
  const last = stops.length - 1
  return (
    <ol aria-label="Route" className="relative">
      {stops.map((stop, i) => {
        const end = i === 0 || i === last
        return (
          <li key={`${i}-${stop}`} className="relative flex items-center gap-3 py-1">
            {i < last && (
              <span
                aria-hidden="true"
                className="absolute left-[0.4375rem] top-1/2 h-full w-0.5 bg-gradient-to-b from-indigo-400/70 to-indigo-500/70"
              />
            )}
            <span
              aria-hidden="true"
              className={`relative z-10 flex h-4 w-4 shrink-0 items-center justify-center rounded-full ${
                end ? 'bg-indigo-300' : 'border-2 border-arc bg-neutral-900'
              }`}
            >
              {end && <span className="h-1.5 w-1.5 rounded-full bg-neutral-900" />}
            </span>
            <span className={`min-w-0 truncate text-sm ${end ? 'font-semibold text-white' : 'text-gray-300'}`}>
              {stop}
            </span>
            {!end && <span className="shrink-0 text-[11px] text-arc">change</span>}
          </li>
        )
      })}
    </ol>
  )
}
