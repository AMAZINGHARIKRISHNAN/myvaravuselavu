// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const { save, state } = vi.hoisted(() => ({ save: vi.fn(async () => {}), state: { settings: {} } }))
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }))
vi.mock('../../hooks/useSettings', () => ({ useSettings: () => ({ settings: state.settings, save }) }))
vi.mock('../../context/ToastContext', () => ({ useToast: () => ({ toast: vi.fn() }) }))

const { default: ShortcutSetup } = await import('./ShortcutSetup')

beforeEach(() => {
  vi.clearAllMocks()
  state.settings = {}
})

describe('setting up the iPhone Shortcut', () => {
  it('makes and saves a private key on request', async () => {
    render(<ShortcutSetup />)
    fireEvent.click(screen.getByRole('button', { name: 'Set up the iPhone Shortcut' }))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(save.mock.calls[0][0].shortcutKey).toMatch(/^[0-9a-f]{64}$/)
  })

  it('shows the address and the text to paste, with this account and key', () => {
    state.settings = { shortcutKey: 'a'.repeat(64) }
    render(<ShortcutSetup />)
    expect(screen.getByText(/users\/u1\/shortcutInbox/)).toBeInTheDocument()
    expect(screen.getByText(new RegExp(`"key":\\{"stringValue":"${'a'.repeat(64)}"\\}`))).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy address' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy text' })).toBeInTheDocument()
  })

  it('turns the Shortcut off by clearing the key', async () => {
    state.settings = { shortcutKey: 'a'.repeat(64) }
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(<ShortcutSetup />)
    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }))
    await waitFor(() => expect(save).toHaveBeenCalledWith({ shortcutKey: null }))
  })

  // Offline, the server never answers. The buttons used to wait for it and
  // stayed disabled until the connection came back.
  it('does not wait on the server before the buttons work again', async () => {
    save.mockImplementationOnce(() => new Promise(() => {}))
    state.settings = { shortcutKey: 'a'.repeat(64) }
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(<ShortcutSetup />)
    fireEvent.click(screen.getByRole('button', { name: 'Make a new key' }))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Turn off' })).not.toBeDisabled())
  })
})
