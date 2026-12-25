// An on/off switch. The label is for screen readers; the row around it says
// the same thing in words.
export default function Switch({ checked, onChange, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`tap-target relative h-7 w-12 shrink-0 rounded-full border transition-colors duration-200 touch-manipulation ${
        checked ? 'switch-on border-transparent' : 'border-white/10 bg-neutral-700'
      }`}
    >
      <span
        aria-hidden="true"
        className={`absolute left-0.5 top-0.5 h-[1.375rem] w-[1.375rem] rounded-full transition-transform duration-200 ${
          checked ? 'translate-x-5 bg-white' : 'bg-gray-300'
        }`}
      />
    </button>
  )
}
