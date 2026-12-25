


export default function SourcePills({ value, onChange, sources }) {
  return (
    <div className="flex flex-wrap gap-2">
      {sources.map((s) => (
        <button
          key={s}
          type="button"
          onClick={() => onChange(s)}
          className={`min-h-9 rounded-full px-3.5 text-xs font-semibold transition-all active:scale-95 touch-manipulation ${
            value === s
              ? 'bg-indigo-600 text-white dark:bg-indigo-500'
              : 'border border-gray-200 bg-gray-100/80 text-gray-700 dark:border-transparent dark:bg-neutral-800/50 dark:text-gray-300'
          }`}
        >
          {s === 'Cash' ? '💵 Cash' : s}
        </button>
      ))}
    </div>
  )
}
