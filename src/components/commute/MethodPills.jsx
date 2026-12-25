import { COMMUTE_METHODS } from '../../lib/commute'


export default function MethodPills({ value, onChange, options = COMMUTE_METHODS }) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((m) => (
        <button
          key={m}
          type="button"
          onClick={() => onChange(m)}
          className={`rounded-full px-3.5 py-2 text-xs font-semibold transition-all active:scale-95 touch-manipulation ${
            value === m
              ? 'bg-indigo-600 text-white dark:bg-indigo-500'
              : 'border border-gray-200 bg-gray-100/80 text-gray-700 dark:border-transparent dark:bg-neutral-800/50 dark:text-gray-300'
          }`}
        >
          {m}
        </button>
      ))}
    </div>
  )
}
