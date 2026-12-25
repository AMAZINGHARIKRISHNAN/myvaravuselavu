// The single door between this app and Gemini.
//
// The key is yours and stays in your own settings; see aiKey.js for why it is
// not built into the site. Keep billing off on its Google project all the same:
// then the worst a lost key can cost is a spent free quota.
//
// Everything the AI layer ever does goes through here, so the other rules are
// enforced in one auditable place rather than trusted to every caller:
//
//   · THE MODEL NEVER COMPUTES MONEY. It receives numbers that money.js and the
//     deterministic engines already worked out, and turns them into sentences.
//     Nothing here adds, subtracts or projects anything.
//   · PER-FEATURE CONTROLS. Receipts and free-form questions require opt-in;
//     other ready features start on unless disabled. See AI_FEATURES below.
//   · FAIL LOUD, SO CALLERS CAN FAIL SOFT. ask() throws on any problem. It never
//     returns a half-answer or a fabricated one, because every caller has a
//     local fallback that is better than a guess.

import { apiKey, hasApiKey } from './aiKey'

// Two models, each the other's stand-in. The big one is the default. Measured on
// 20 December 2026, it took three minutes for one picture, was then busy, and ran
// out of free quota after a handful of calls, while the lite one kept answering
// in two or three seconds.
export const MODEL_FLASH = 'gemini-flash-latest'
export const MODEL_LITE = 'gemini-flash-lite-latest'

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models'

export { apiKey, hasApiKey }

// ---- Feature flags (per device, all off) -----------------------------------
//
// localStorage rather than the settings doc: this is a per-device consent
// decision, and it keeps the Firestore schema untouched.
const FLAG_PREFIX = 'vs_ai_'

// `ready` flips as each build phase lands. Settings only renders switches for
// features that actually do something — a toggle that silently does nothing is
// worse than no toggle.
export const AI_FEATURES = [
  // Its own flag and its own warning, like payslips: a receipt photograph is
  // the richest thing this app can send anywhere. It carries the shop, the
  // date, every item bought, and whatever else happens to be in frame.
  {
    key: 'receipts',
    label: 'Receipt scanning',
    hint: 'Sends the receipt PHOTO to Google — shop, date and every line item. Fills the entry form; you still choose the card and press save',
    ready: true,
    sensitive: true,
    // OPT-IN, unlike everything else here.
    //
    // The general default is on: one user, his own key, his own data, and
    // making him find a settings screen before a feature works protects
    // nobody. A receipt photograph is the exception — it is the richest thing
    // this app can transmit, and whatever else was on the table when the photo
    // was taken goes with it. That deserves a deliberate yes.
    //
    // Marked on this feature rather than derived from `sensitive`, so turning
    // it on does not quietly switch off payslip reading, which is already used.
    defaultOff: true,
  },
  // Opt-in for the same reason: a bank history names people and shops.
  {
    key: 'statements',
    label: 'Screenshot import',
    hint: 'Sends the screenshots you choose (MUFG, Pasmo, PayPay, your Indian bank or UPI) to Google to be read. You check the list before anything is saved',
    ready: true,
    sensitive: true,
    defaultOff: true,
  },
  // Opt-in like receipts: a utility bill prints a name, an address and a
  // customer number, even though only the figures are kept.
  {
    key: 'bills',
    label: 'Bill reading',
    hint: 'Sends the electricity, gas, water or internet bill you choose to Google to be read. Only the amount, dates and usage are kept, and you check them first',
    ready: true,
    sensitive: true,
    defaultOff: true,
  },
  { key: 'entry', label: 'Conversational entry', hint: 'Describe what happened and it fills the forms — it asks about anything it is unsure of, and nothing saves until you confirm', ready: true },
  { key: 'insights', label: 'Spoken insights', hint: 'Rewords the figures your device already worked out into plain sentences. It never computes anything, and falls back to the built-in wording when off', ready: true },
  // Its own flag, and worded so the trade is visible before it is switched on:
  // a payslip is not a receipt, and the whole image is sent.
  {
    key: 'payslips',
    label: 'Payslip reading',
    hint: 'Sends the whole payslip image — employer and employee number included',
    ready: true,
    sensitive: true,
  },
]

const isAiFeature = (key) => AI_FEATURES.some((f) => f.key === key)

// ON unless explicitly turned off.
//
// This was opt-in, which is the right default for an app with users who did
// not choose its trade-offs. This app has exactly one user, it is his own key,
// his own data and his own free-tier quota, and making him find a settings
// screen before a feature works is friction protecting nobody. The switches
// stay so anything can be turned off; they just start on.
//
// Only a feature that is actually BUILT counts. `ready: false` means the code
// is not there, and defaulting those on would enable a thing that cannot work.
export function aiEnabled(feature) {
  const spec = AI_FEATURES.find((f) => f.key === feature)
  if (!spec?.ready) return false
  try {
    const stored = localStorage.getItem(FLAG_PREFIX + feature)
    // A feature marked defaultOff must be switched on deliberately; everything
    // else is on unless it was switched off.
    if (spec.defaultOff) return stored === 'on'
    return stored !== 'off'
  } catch {
    // Private mode, or storage blocked. On is the useful answer for ordinary
    // features and the rate guard still applies in memory — but an opt-in one
    // stays off, because an unreadable switch is not consent.
    return !spec.defaultOff
  }
}

export function setAiEnabled(feature, on) {
  if (!isAiFeature(feature)) return false
  try {
    localStorage.setItem(FLAG_PREFIX + feature, on ? 'on' : 'off')
  } catch {
    /* private mode — the toggle just won't persist */
  }
  return on
}

// ---- Rate guard -------------------------------------------------------------
//
// The free tier allows roughly 15 requests a minute and 1500 a day. Going over
// does not cost money, it just starts failing — but a burst of failures in the
// middle of logging an expense reads as a broken app, so the guard refuses
// locally first and the caller falls back cleanly.
//
// Three limits, because they catch different mistakes: a debounce catches a
// double-tap, the per-minute window catches a loop, the daily cap catches a
// runaway left open in a tab.
// The model is shared and free, so "busy" is a normal answer rather than a
// failure. Tried again rather than surfaced, because the user cannot do anything
// with "try again" that the app cannot do for them: first the other model at
// once, then the first one after a breath. The time limits are for one try.
const RETRY_BACKOFF_MS = 1200
const TEXT_TIMEOUT_MS = 15_000
const IMAGE_TIMEOUT_MS = 40_000
// Not now (busy, out of quota, a fault at their end), or that model is gone.
const TRY_ANOTHER = [404, 429, 500, 503]
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const RPM_LIMIT = 15
const RPD_LIMIT = 1500
const MIN_GAP_MS = 900

const DAY_KEY = 'vs_ai_day'
let recentCalls = []
// -Infinity, not 0: with a 0 sentinel the very first call at timestamp 0 reads
// as "0ms since the last one" and debounces itself.
let lastCallAt = -Infinity

// The local calendar day, so the daily count resets at local midnight.
const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function readDaily() {
  try {
    const raw = JSON.parse(localStorage.getItem(DAY_KEY) || '{}')
    return raw.date === today() ? raw.count || 0 : 0
  } catch {
    return 0
  }
}

function bumpDaily() {
  try {
    localStorage.setItem(DAY_KEY, JSON.stringify({ date: today(), count: readDaily() + 1 }))
  } catch {
    /* private mode — the in-memory limits still apply */
  }
}

// Exported so tests can reset between cases.
export function resetRateGuard() {
  recentCalls = []
  lastCallAt = -Infinity
}

export function rateCheck(now = Date.now()) {
  recentCalls = recentCalls.filter((t) => now - t < 60_000)
  if (now - lastCallAt < MIN_GAP_MS) return { ok: false, reason: 'debounce' }
  if (recentCalls.length >= RPM_LIMIT) return { ok: false, reason: 'rpm' }
  if (readDaily() >= RPD_LIMIT) return { ok: false, reason: 'rpd' }
  return { ok: true }
}

function recordCall(now = Date.now()) {
  recentCalls.push(now)
  lastCallAt = now
  bumpDaily()
}

// ---- Availability -----------------------------------------------------------

export const isOnline = () =>
  typeof navigator === 'undefined' || navigator.onLine !== false

// The question every caller asks before reaching for the model. False is not an
// error — it is the normal state, and it means "use the local path".
export function isAvailable(feature) {
  if (!isAiFeature(feature)) return false
  // No key configured → the AI layer does not exist and never calls out.
  if (!hasApiKey()) return false
  if (!aiEnabled(feature)) return false
  if (!isOnline()) return false
  return rateCheck().ok
}

// Why a feature cannot call the model right now, in words a person can act
// on; null when it can. Same checks as isAvailable, in the same order.
export function unavailableReason(feature) {
  if (!hasApiKey()) return 'No Gemini key is saved yet, so only the normal forms work. Add one in Settings → AI.'
  if (!aiEnabled(feature)) {
    const label = AI_FEATURES.find((f) => f.key === feature)?.label || 'This AI feature'
    return `${label} is switched off. Turn it on in Settings → AI.`
  }
  if (!isOnline()) return 'You are offline. Use the normal form, or try again when you are connected.'
  if (!rateCheck().ok) return 'Too many AI requests just now. Wait a few seconds and try again.'
  return null
}

// What to tell a person when ask() failed: a refused key, a busy model and a
// dead connection each need something different from them.
export function failureText(err) {
  const message = String(err?.message || '').replace(/^ai: /, '')
  if (/rate limited|quota|exhausted/i.test(message)) {
    return 'Google’s free limit was reached for now. Wait a minute and try again.'
  }
  if (/high demand|overloaded|unavailable|503/i.test(message)) return 'Google is busy right now. Try again in a minute.'
  if (/key|referer|blocked|permission/i.test(message)) return `Google said: ${message}`
  if (/network|offline|no answer/i.test(message)) return 'Check the internet and try again.'
  return 'Try again, or use a clearer picture.'
}

// ---- Privacy ----------------------------------------------------------------

// What may leave the device.
//
// Built by allow-list, never by deletion: a blob is assembled field by field
// from figures that were already computed, so a new field somewhere else in the
// app cannot silently start travelling. Free text never qualifies — notes,
// friend and group names, store names typed by hand, PINs, account numbers.
// Categories and amounts do, because they are the question being asked.
export function minimalContext(scope = {}) {
  const num = (v) => (Number.isFinite(v) ? Math.round(v) : undefined)
  const round2 = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : undefined)

  const context = {
    currency: scope.currency === 'INR' ? 'INR' : 'JPY',
    month: scope.month,
    income: num(scope.income),
    expenses: num(scope.expenses),
    transfers: num(scope.transfers),
    netSavings: num(scope.netSavings),
    savingsRate: Number.isFinite(scope.savingsRate)
      ? Math.round(scope.savingsRate * 100) / 100
      : undefined,
    daysToSalary: num(scope.daysToSalary),
    safePerDay: num(scope.safePerDay),
    daysLeft: num(scope.daysLeft),
    projectedSpend: num(scope.projectedSpend),
  }

  // Category totals: the name is from the app's own fixed list, never typed.
  if (scope.byCategory && typeof scope.byCategory === 'object') {
    context.byCategory = Object.fromEntries(
      Object.entries(scope.byCategory)
        .filter(([, v]) => Number.isFinite(v) && v > 0)
        .map(([k, v]) => [String(k).slice(0, 24), Math.round(v)])
    )
  }

  // Signals from forecast.js — already reduced to shapes, never raw records.
  //
  // Enumerated field by field, like everything else here. The list grew when
  // narration needed real figures to phrase, and growing it was the right move
  // ONLY because it is still an allow-list: a new field added to a signal
  // somewhere else in the app cannot start travelling by being added, it has to
  // be named here deliberately.
  //
  // Every entry is a NUMBER, a boolean, or a word from a fixed vocabulary
  // (kind, currency, direction, and a category from the app's own list). No
  // free text reaches this — no notes, no store names, no account labels.
  if (Array.isArray(scope.signals)) {
    const NUMBERS = [
      'amount', 'day', 'spent', 'upcoming', 'projectedSpend', 'projectedLeftover',
      'perDay', 'perDaySoFar', 'daysLeft', 'daysInMonth', 'dayOfMonth',
      'cap', 'remaining', 'crossesOnDay',
      'average', 'delta', 'ratio',
      'tripsToBreakEven', 'breakEvenDays', 'daysUsed',
      'daysToSalary', 'available', 'projectedAtPayday', 'shortfall', 'daysOfRunway',
    ]
    const FLAGS = ['exceeded', 'withinMonth', 'brokenEven', 'willRunOut', 'expired']
    const WORDS = { currency: ['JP', 'IN'], direction: ['up', 'down'] }

    context.signals = scope.signals
      .filter((s) => s && typeof s.kind === 'string')
      .map((s) => {
        const out = { kind: s.kind }
        if (s.category) out.category = String(s.category).slice(0, 24)
        for (const key of NUMBERS) {
          // A ratio is the one figure that is meaningful below 1, so it keeps
          // two decimals where everything else is whole money.
          const value = key === 'ratio' ? round2(s[key]) : num(s[key])
          if (value !== undefined) out[key] = value
        }
        for (const key of FLAGS) if (typeof s[key] === 'boolean') out[key] = s[key]
        for (const [key, allowed] of Object.entries(WORDS)) {
          if (allowed.includes(s[key])) out[key] = s[key]
        }
        return out
      })
  }

  // Drop the undefineds so the prompt carries no empty keys.
  return JSON.parse(JSON.stringify(context))
}

// ---- The call ---------------------------------------------------------------

// Models like to wrap JSON in ``` fences and prose. Pull out the object.
export function stripJsonFences(text) {
  const raw = String(text || '').trim()
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const body = (fenced ? fenced[1] : raw).trim()
  // Fall back to the outermost {...} or [...] when the model added a sentence.
  if (!/^[[{]/.test(body)) {
    const start = body.search(/[[{]/)
    const end = Math.max(body.lastIndexOf('}'), body.lastIndexOf(']'))
    if (start !== -1 && end > start) return body.slice(start, end + 1)
  }
  return body
}

// A compressed data URL from imageCompress.js → the inlineData part the API
// wants. Split rather than regex-replaced so a malformed URL throws here
// rather than sending garbage.
export function dataUrlToInline(dataUrl) {
  const [header, data] = String(dataUrl || '').split(',')
  const mimeType = header?.match(/^data:([^;]+);base64$/)?.[1]
  if (!mimeType || !data) throw new Error('not a base64 data URL')
  return { inlineData: { mimeType, data } }
}

// Pull the answer out of a generateContent response. The text can arrive split
// across several parts, so they are joined rather than [0] being assumed.
export function readCandidateText(payload) {
  const candidate = payload?.candidates?.[0]
  const parts = candidate?.content?.parts
  if (!Array.isArray(parts)) return ''
  return parts
    .map((p) => (typeof p?.text === 'string' ? p.text : ''))
    .join('')
    .trim()
}

// The one call.
//
// Throws on every failure mode — no key, offline, rate-limited, 4xx/5xx,
// safety-blocked, empty, unparseable — because every caller has a local
// fallback, and a caller that has to guess whether a returned string is real is
// a caller that will get it wrong.
export async function ask(prompt, { json = false, image = null, model = MODEL_FLASH, feature } = {}) {
  const key = apiKey()
  if (!key) throw new Error('ai: no API key configured')
  if (feature && !aiEnabled(feature)) throw new Error('ai: feature off')
  if (!isOnline()) throw new Error('ai: offline')

  const gate = rateCheck()
  if (!gate.ok) throw new Error(`ai: rate limited (${gate.reason})`)

  const parts = [{ text: String(prompt || '') }]
  if (image) parts.push(dataUrlToInline(image))

  // Counted before the request, not after: a rate guard that only counts
  // successes does not guard against the failure loop that actually burns quota.
  recordCall()

  const body = {
    contents: [{ parts }],
    generationConfig: {
      // Ask for JSON at the protocol level rather than hoping the prompt is
      // obeyed. stripJsonFences still runs, because a model can ignore this.
      ...(json ? { responseMimeType: 'application/json' } : {}),
      // The same sentence should produce the same records twice. Creativity is
      // not a virtue when reading someone's spending.
      temperature: 0,
    },
  }

  const other = model === MODEL_LITE ? MODEL_FLASH : MODEL_LITE
  let late = false
  for (const [turn, name] of [model, other, model].entries()) {
    if (turn === 2) await sleep(RETRY_BACKOFF_MS)
    // A weak signal can leave a request open for minutes with the button stuck
    // on "Reading…". Photos get longer, because uploading one is most of the wait.
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), image ? IMAGE_TIMEOUT_MS : TEXT_TIMEOUT_MS)
    try {
      return await send({ key, model: name, body, json, signal: abort.signal })
    } catch (err) {
      const timedOut = abort.signal.aborted
      late ||= timedOut
      // Two tries once one has run out of time; nobody waits for a third.
      const last = turn === 2 || (turn === 1 && late)
      if (last && timedOut) throw new Error('ai: no answer in time, the connection may be weak')
      if (last || !(timedOut || TRY_ANOTHER.includes(err.status))) throw err
    } finally {
      clearTimeout(timer)
    }
  }
}

async function send({ key, model, body, json, signal }) {
  const request = () =>
    fetch(`${ENDPOINT}/${model}:generateContent`, {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        // Header rather than ?key= so the key stays out of URLs, and therefore
        // out of anything that logs them.
        'x-goog-api-key': key,
      },
      body: JSON.stringify(body),
    })

  let response
  try {
    response = await request()
  } catch {
    // DNS failure, CORS, dropped connection — indistinguishable here, and the
    // caller's response to all of them is the same: go local.
    throw new Error('ai: network request failed')
  }

  if (!response.ok) {
    // Surface Google's own message where there is one: "API key not valid" and
    // "Requests from referer … are blocked" are the two the user will actually
    // hit while setting the key up, and paraphrasing them helps nobody.
    let detail = `HTTP ${response.status}`
    try {
      const body = await response.json()
      if (body?.error?.message) detail = body.error.message
    } catch {
      /* error body was not JSON — the status is all we have */
    }
    // The status lets ask() tell "not now" from "no".
    throw Object.assign(new Error(`ai: ${detail}`), { status: response.status })
  }

  const payload = await response.json().catch(() => null)

  // A prompt refused on safety grounds comes back 200 with no candidate.
  const blocked = payload?.promptFeedback?.blockReason
  if (blocked) throw new Error(`ai: blocked (${blocked})`)

  const text = readCandidateText(payload)
  if (!text) throw new Error('ai: empty response')

  if (!json) return text

  try {
    return JSON.parse(stripJsonFences(text))
  } catch {
    throw new Error('ai: response was not JSON')
  }
}
