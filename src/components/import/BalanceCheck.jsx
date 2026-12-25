import { CheckCircle2, Scale } from 'lucide-react'
import { formatByCountry } from '../../lib/format'
import { showDay } from '../../lib/statementPlan'

// The balance on the picture against the one in the app (see lib/balanceCheck).
// Correcting it is offered only when nothing is left to add: before that, the
// difference may simply be the lines still waiting.
export default function BalanceCheck({ check, place, onFix }) {
  const show = (amount) => formatByCountry(amount, place.country)
  const day = showDay(check.date)
  const matches = check.known && check.diff === 0

  return (
    <div className={`space-y-2 rounded-xl px-3 py-2.5 text-xs leading-relaxed ${matches ? 'bg-emerald-500/10' : 'bg-amber-500/10'}`}>
      {matches ? (
        <p className="flex items-start gap-2 text-emerald-300">
          <CheckCircle2 size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            Balance matches the picture{check.waiting ? ' once these are added' : ''}: {show(check.picture)} on {day}
          </span>
        </p>
      ) : (
        <>
          <p className="flex items-start gap-2 text-amber-300">
            <Scale size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              {check.known ? (
                <>
                  <span className="font-semibold">Balance differs by {show(Math.abs(check.diff))}.</span> On {day} the picture
                  says {show(check.picture)}, and the app {check.waiting ? 'will say' : 'says'} {show(check.app)}.
                </>
              ) : (
                <>
                  The app does not know the {place.label} balance yet. The picture says {show(check.picture)} on {day}.
                </>
              )}
            </span>
          </p>
          {check.hint && <p className="text-gray-300">{check.hint}</p>}
          {check.waiting ? (
            <p className="text-gray-400">Add the lines first. After that you can set the balance from the picture here.</p>
          ) : (
            <button type="button" onClick={onFix} className="btn-ghost min-h-11 w-full text-sm">
              Use {show(check.picture)}
            </button>
          )}
        </>
      )}
    </div>
  )
}

// PayPay Points on the picture against the app's (see pointsCheck). Points are
// store money, kept with the other store points on Shopping, never as yen.
export function PointsCheck({ check, onFix }) {
  const pts = (n) => `${Math.abs(n).toLocaleString()} pt`
  const matches = check.diff === 0
  return (
    <div className={`space-y-2 rounded-xl px-3 py-2.5 text-xs leading-relaxed ${matches ? 'bg-emerald-500/10' : 'bg-amber-500/10'}`}>
      {matches ? (
        <p className="flex items-start gap-2 text-emerald-300">
          <CheckCircle2 size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            PayPay Points match the picture{check.waiting ? ' once these are added' : ''}: {pts(check.picture)}
          </span>
        </p>
      ) : (
        <>
          <p className="flex items-start gap-2 text-amber-300">
            <Scale size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              <span className="font-semibold">PayPay Points differ by {pts(check.diff)}.</span> The picture says{' '}
              {pts(check.picture)}, and the app {check.waiting ? 'will have' : 'has'} {pts(check.app)}.
            </span>
          </p>
          {check.waiting ? (
            <p className="text-gray-400">Add the lines first. After that you can set the points from the picture here.</p>
          ) : (
            <button type="button" onClick={onFix} className="btn-ghost min-h-11 w-full text-sm">
              Use {pts(check.picture)}
            </button>
          )}
        </>
      )}
    </div>
  )
}
