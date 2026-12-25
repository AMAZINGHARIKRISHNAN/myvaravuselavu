// The Gemini key, kept apart from ai.js so the settings hook can hand it over
// without pulling in the rest of the AI layer.
//
// It is stored in your own settings document, which only your login can read,
// and NEVER in the published site. It used to be built into the bundle, relying
// on a website restriction at Google; keys made since May 2026 cannot have one,
// and Google switches off a key it finds in a public page. So the key is pasted
// once, in Settings or on the Import page, and reaches your other devices with
// the rest of your settings.
let saved = ''

export function setApiKey(key) {
  saved = typeof key === 'string' ? key.trim() : ''
}

// The .env value is for `npm run dev` and the tests only. In a production build
// DEV is the constant false, so the minifier drops the value itself with it.
// Read through a function, not a module constant: tests stub the env.
export const apiKey = () => saved || (import.meta.env.DEV ? import.meta.env.VITE_GEMINI_API_KEY : '') || ''
export const hasApiKey = () => apiKey().length > 0

// Catches a half-copied key or the wrong thing on the clipboard. Whether Google
// accepts it is what the connection test is for.
export const looksLikeKey = (text) => /^[\w.-]{30,200}$/.test(String(text || '').trim())
