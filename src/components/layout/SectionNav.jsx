import { NavLink, useLocation } from 'react-router-dom'
import { sectionFor } from './navigation'

// `commute`: whether commute mode is on. Its tab is there only while it is, or
// while you are on that page.
export default function SectionNav({ commute = true }) {
  const { pathname } = useLocation()
  const section = sectionFor(pathname)
  if (!section) return null

  return (
    <nav aria-label={`${section.label} sections`} className="mb-5 space-y-2">
      <p className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
        {section.label}
      </p>
      <div className="flex flex-wrap gap-1.5 sm:gap-2">
        {section.items.filter(({ to }) => commute || to !== '/commute' || to === pathname).map(({ to, label, Icon }) => (
          <NavLink key={to} to={to} end className={({ isActive }) =>
            `inline-flex min-h-11 items-center gap-1.5 rounded-xl px-2.5 py-2 text-[13px] font-medium sm:gap-2 sm:px-3 sm:text-sm transition-colors ${
              isActive
                ? 'bg-indigo-600 text-white dark:bg-indigo-500'
                : 'bg-white text-gray-600 hover:bg-gray-100 dark:bg-neutral-900 dark:text-gray-300 dark:hover:bg-neutral-800'
            }`
          }>
            <Icon size={15} aria-hidden="true" />
            {label}
          </NavLink>
        ))}
      </div>
    </nav>
  )
}
