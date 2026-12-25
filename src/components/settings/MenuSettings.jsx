import { HIDEABLE } from '../layout/navigation'
import { useSettings } from '../../hooks/useSettings'
import { useToast } from '../../context/ToastContext'

// Choose what the menu shows. Hiding a page only takes it out of the menu: its
// records stay, and links to it still open it.
export default function MenuSettings() {
  const { settings, save } = useSettings()
  const { toast } = useToast()
  const hidden = settings?.hiddenMenu ?? []

  const toggle = (to) => {
    const next = hidden.includes(to) ? hidden.filter((h) => h !== to) : [...hidden, to]
    Promise.resolve(save({ hiddenMenu: next })).catch(() => toast('Could not save that. Try again.'))
  }

  return (
    <>
      <p className="text-xs text-gray-500 dark:text-gray-400">
        Turn off what you don’t use. Nothing is deleted, and you can turn it back on here.
      </p>
      <div className="space-y-1">
        {HIDEABLE.map(({ to, label, hint, Icon }) => (
          <label key={to} className="flex min-h-11 items-center gap-3 rounded-xl px-1 touch-manipulation">
            <Icon size={16} className="shrink-0 text-indigo-300" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm text-gray-900 dark:text-gray-100">{label}</span>
              <span className="block truncate text-[11px] text-gray-500 dark:text-gray-400">{hint}</span>
            </span>
            <input
              type="checkbox"
              aria-label={`Show ${label}`}
              checked={!hidden.includes(to)}
              onChange={() => toggle(to)}
              className="h-5 w-5 shrink-0 accent-indigo-600"
            />
          </label>
        ))}
      </div>
    </>
  )
}
