// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, fireEvent } from '@testing-library/react'
import { renderPage, SETTINGS, emptyCollection, balancesFixture } from '../test/harness'

// A top-up used to await the server, leaving the sheet on "Saving…" offline.

const save = vi.fn(() => ({ ids: ['r'], done: new Promise(() => {}) })) // the server never answers
const add = vi.fn(() => new Promise(() => {}))

vi.mock('../lib/firebase', () => ({ db: {}, auth: {}, app: {} }))
vi.mock('../hooks/useQueuedSave', () => ({ useQueuedSave: () => save }))
vi.mock('../hooks/useCollection', () => ({ useCollection: () => ({ ...emptyCollection(), add }) }))
vi.mock('../hooks/useAccountBalances', () => ({ useAccountBalances: () => balancesFixture() }))
vi.mock('../hooks/useSettings', () => ({
  useSettings: () => ({ settings: SETTINGS, save: vi.fn(), loading: false }),
}))
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u1' }, loading: false }),
  AuthProvider: ({ children }) => children,
}))

const { default: Balances } = await import('./Balances')

beforeEach(() => vi.clearAllMocks())

const submit = () => fireEvent.submit(document.querySelector('form'))

describe('Balances: topping up a card', () => {
  it('saves through the outbox and closes without waiting for the server', () => {
    renderPage(<Balances />)
    fireEvent.click(screen.getByRole('button', { name: 'Top up Pasmo' }))
    fireEvent.change(screen.getByLabelText('Amount (¥)'), { target: { value: '3000' } })
    submit()

    expect(add).not.toHaveBeenCalled()
    expect(save).toHaveBeenCalledTimes(1)
    expect(save.mock.calls[0][0][0]).toMatchObject({
      op: 'set',
      name: 'pasmoRecharges',
      data: { card: 'Pasmo', amount: 3000, paidFrom: 'Cash', setTo: null },
    })
    expect(screen.queryByText('Top up Pasmo')).not.toBeInTheDocument()
  })

  it('refuses an empty date with a message', () => {
    renderPage(<Balances />)
    fireEvent.click(screen.getByRole('button', { name: 'Top up Pasmo' }))
    fireEvent.change(screen.getByLabelText('Amount (¥)'), { target: { value: '3000' } })
    fireEvent.change(document.querySelector('input[type="date"]'), { target: { value: '' } })
    submit()
    expect(save).not.toHaveBeenCalled()
    expect(screen.getByText('Pick the date.')).toBeInTheDocument()
  })

  it('lists every account as a balance row, with no dead "untracked" rows', () => {
    renderPage(<Balances />)
    expect(screen.queryByText(/Set its current balance in Settings/)).not.toBeInTheDocument()
    expect(screen.getByText('ICICI')).toBeInTheDocument()
  })
})
