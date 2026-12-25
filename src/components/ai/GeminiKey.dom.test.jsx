// @vitest-environment jsdom
import { beforeEach, describe, it, expect, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { apiKey, setApiKey } from '../../lib/aiKey'

const state = vi.hoisted(() => ({}))
vi.mock('../../hooks/useSettings', () => ({ useSettings: () => ({ settings: state.settings, loading: false, save: state.save }) }))
vi.mock('../../context/ToastContext', () => ({ useToast: () => ({ toast: state.toast }) }))
const { default: GeminiKey } = await import('./GeminiKey')

const KEY = `AQ.${'made-up-'.repeat(6)}wxyz`
beforeEach(() => {
  setApiKey('')
  Object.assign(state, { settings: {}, save: vi.fn(async () => {}), toast: vi.fn() })
})

describe('GeminiKey', () => {
  it('saves a pasted key to the settings and uses it at once', async () => {
    render(<GeminiKey />)
    const box = screen.getByLabelText(/Paste your Gemini key/)
    fireEvent.change(box, { target: { value: 'AQ.half' } })
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    expect(screen.getByText(/does not look like a whole key/)).toBeInTheDocument()
    fireEvent.change(box, { target: { value: ` ${KEY}\n` } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })))
    expect(state.save).toHaveBeenCalledWith({ geminiKey: KEY })
    expect(apiKey()).toBe(KEY)
  })

  it('shows only the end of a saved key, and can remove it', async () => {
    state.settings = { geminiKey: KEY }
    const { container } = render(<GeminiKey />)
    expect(screen.getByText(/ends in wxyz/)).toBeInTheDocument()
    expect(container.innerHTML).not.toContain(KEY)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Remove' })))
    expect(state.save).toHaveBeenCalledWith({ geminiKey: null })
  })
})
