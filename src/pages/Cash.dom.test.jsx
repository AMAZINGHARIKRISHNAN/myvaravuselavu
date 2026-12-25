// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, fireEvent } from '@testing-library/react'
import { renderPage, SETTINGS, emptyCollection } from '../test/harness'

// The Cash sheets used to await the server, so on a weak signal they sat on
// "Saving…" for minutes. They now hand the write to the phone and close.

const save = vi.fn(() => ({ ids: ['x'], done: new Promise(() => {}) })) // the server never answers
const add = vi.fn(() => new Promise(() => {}))

vi.mock('../lib/firebase', () => ({ db: {}, auth: {}, app: {} }))
vi.mock('../hooks/useQueuedSave', () => ({ useQueuedSave: () => save }))
vi.mock('../hooks/useCollection', () => ({ useCollection: () => ({ ...emptyCollection(), add }) }))
vi.mock('../hooks/useSettings', () => ({
  useSettings: () => ({ settings: SETTINGS, save: vi.fn(), loading: false }),
}))
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u1' }, loading: false }),
  AuthProvider: ({ children }) => children,
}))

const { default: Cash } = await import('./Cash')

beforeEach(() => vi.clearAllMocks())

const submit = () => fireEvent.submit(document.querySelector('form'))

describe('Cash: counting', () => {
  it('saves through the outbox and closes without waiting for the server', () => {
    renderPage(<Cash />)
    fireEvent.click(screen.getByRole('button', { name: /^Count$/ }))
    fireEvent.click(screen.getByRole('button', { name: 'One more 1000' }))
    submit()

    expect(add).not.toHaveBeenCalled()
    expect(save).toHaveBeenCalledTimes(1)
    const [op] = save.mock.calls[0][0]
    expect(op).toMatchObject({ op: 'set', name: 'cashCounts' })
    expect(op.data).toMatchObject({ stash: 'Wallet', total: 1000, country: 'JP' })
    expect(screen.queryByText('Count cash')).not.toBeInTheDocument()
  })

  it('refuses an empty date with a message', () => {
    renderPage(<Cash />)
    fireEvent.click(screen.getByRole('button', { name: /^Count$/ }))
    fireEvent.change(document.querySelector('input[type="date"]'), { target: { value: '' } })
    submit()
    expect(save).not.toHaveBeenCalled()
    expect(screen.getByText('Pick the day you counted it.')).toBeInTheDocument()
  })

  it('files "wallet" under the Wallet already known, not as a second place', () => {
    renderPage(<Cash />)
    fireEvent.click(screen.getByRole('button', { name: /^Count$/ }))
    fireEvent.change(screen.getByPlaceholderText(/type another place/), { target: { value: ' wallet' } })
    submit()
    expect(save.mock.calls[0][0][0].data.stash).toBe('Wallet')
  })
})

describe('Cash: withdrawing', () => {
  it('saves through the outbox and closes', () => {
    renderPage(<Cash />)
    fireEvent.click(screen.getByRole('button', { name: /Withdraw/ }))
    fireEvent.change(screen.getByLabelText(/Amount/), { target: { value: '10000' } })
    submit()
    expect(save).toHaveBeenCalledTimes(1)
    expect(save.mock.calls[0][0][0]).toMatchObject({
      name: 'withdrawals',
      data: { account: 'MUFJ', amount: 10000, country: 'JP' },
    })
    expect(screen.queryByText('Withdraw from bank')).not.toBeInTheDocument()
  })

  it('refuses a negative amount', () => {
    renderPage(<Cash />)
    fireEvent.click(screen.getByRole('button', { name: /Withdraw/ }))
    fireEvent.change(screen.getByLabelText(/Amount/), { target: { value: '-10000' } })
    submit()
    expect(save).not.toHaveBeenCalled()
    expect(screen.getByText('Enter how much you took out.')).toBeInTheDocument()
  })
})
