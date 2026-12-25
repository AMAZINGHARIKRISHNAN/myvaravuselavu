import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { reloadForNewBuild } from './lib/lazyWithRetry'

// A deploy renames every hashed chunk, so a page left open (or an installed
// PWA whose service worker just swapped itself in) can ask for a file that no
// longer exists. Vite reports that as `vite:preloadError`; the honest response
// is to pick up the new build rather than show an error screen.
//
// Deliberately no `load` listener resetting the guard here: `load` fires on the
// reload this very handler triggers, so clearing the guard there meant a chunk
// that was genuinely missing reloaded the page forever. lazyWithRetry clears it
// when a chunk actually loads, and the guard times itself out regardless.
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault()
  reloadForNewBuild()
})

// The app has one look now. Preferences from the old themes, suits, sound
// and voice are cleared once so nothing stale sits in the phone's storage.
try {
  for (const key of ['theme', 'skin', 'vs_sound', 'vs_voice', 'vs_voice_cast', 'vs_jarvis_voice']) {
    localStorage.removeItem(key)
  }
  sessionStorage.removeItem('vs_hud_booted')
} catch {
  /* storage blocked: nothing to clear */
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Clear the pre-React splash (see index.html) once the app has actually
// painted. Two frames, not a timeout: the first lets React commit, the second
// lets the browser paint it, so the splash never cross-fades onto a half-drawn
// screen. Removed from the DOM after the fade so it can't swallow a tap.
requestAnimationFrame(() => {
  requestAnimationFrame(() => {
    const splash = document.getElementById('boot')
    if (!splash) return
    splash.classList.add('gone')
    splash.addEventListener('transitionend', () => splash.remove(), { once: true })
    // Belt and braces: if the transition never fires (reduced motion, hidden
    // tab), take it out anyway rather than leaving an invisible overlay.
    setTimeout(() => splash.remove(), 800)
  })
})
