import { afterEach, describe, it, expect, vi } from 'vitest'
import { apiKey, hasApiKey, looksLikeKey, setApiKey } from './aiKey'

afterEach(() => {
  setApiKey('')
  vi.unstubAllEnvs()
})

describe('the Gemini key', () => {
  it('is the one in your settings, and gone when that is', () => {
    vi.stubEnv('VITE_GEMINI_API_KEY', '')
    expect(hasApiKey()).toBe(false)
    setApiKey('  from-settings ')
    expect(apiKey()).toBe('from-settings')
    setApiKey(null)
    expect(hasApiKey()).toBe(false)
  })

  it('never comes from the build outside development', () => {
    vi.stubEnv('VITE_GEMINI_API_KEY', 'from-env')
    expect(apiKey()).toBe('from-env')
    vi.stubEnv('DEV', false)
    expect(apiKey()).toBe('')
  })

  it('spots a half-copied key', () => {
    expect(looksLikeKey(`  AQ.${'a'.repeat(50)}\n`)).toBe(true)
    expect(looksLikeKey('AQ.short')).toBe(false)
    expect(looksLikeKey(`two words ${'a'.repeat(40)}`)).toBe(false)
    expect(looksLikeKey('')).toBe(false)
  })
})
