// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'

// Opening settings checks the document exists and creates it if not. Offline
// on a first launch that check fails, and it used to fail as an unhandled
// rejection — Vitest fails this test if one escapes.
const { ensureSettingsExist, user } = vi.hoisted(() => ({
  ensureSettingsExist: vi.fn(() => Promise.reject(new Error('unavailable'))),
  // One object, as the real auth context gives: the hook re-subscribes when
  // the user changes.
  user: { uid: 'u-settings' },
}))
vi.mock('../lib/firestore', () => ({
  ensureSettingsExist,
  saveSettings: vi.fn(),
  subscribeToSettings: (_uid, { onData }) => {
    onData({ salaryDate: 25, geminiKey: 'a-made-up-key' })
    return () => {}
  },
}))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user }) }))

const { useSettings } = await import('./useSettings')
const { apiKey } = await import('../lib/aiKey')

describe('useSettings', () => {
  it('still serves settings when the create-if-missing check fails', async () => {
    const { result } = renderHook(() => useSettings())
    await Promise.resolve()
    await new Promise((r) => setTimeout(r, 0))
    expect(ensureSettingsExist).toHaveBeenCalledTimes(1)
    expect(result.current.settings).toEqual({ salaryDate: 25, geminiKey: 'a-made-up-key' })
    // And hands the Gemini key to the AI layer, which no build contains.
    expect(apiKey()).toBe('a-made-up-key')
  })
})
