import { useDelayedShow } from '../../hooks/useDelayedShow'

// The screen you see while the app works out who you are.
//
// Firebase Auth usually resolves from its local cache in well under a tenth of
// a second, so this renders NOTHING for the first 400ms: most launches never
// show it, and a splash that flashes and vanishes reads as a glitch.
export default function BootSplash() {
  const visible = useDelayedShow(400)
  if (!visible) return null

  return (
    <div
      role="status"
      aria-label="Starting"
      className="flex min-h-svh flex-col items-center justify-center animate-[fade-in_0.25s_ease-out]"
    >
      <span className="arc-core h-16 w-16 animate-pulse" aria-hidden="true" />
    </div>
  )
}
