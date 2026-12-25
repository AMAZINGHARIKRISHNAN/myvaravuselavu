// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, fireEvent } from '@testing-library/react'

const { sendQueued, confirmEarlierSaves } = vi.hoisted(() => ({
  sendQueued: vi.fn(),
  confirmEarlierSaves: vi.fn(async () => {}),
}))
vi.mock('../../lib/firestore', () => ({ sendQueued, confirmEarlierSaves }))
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }))

const outbox = await import('../../lib/outbox')
const { default: SyncStatus } = await import('./SyncStatus')

const item = (patch) => ({ key: 'k1', uid: 'u1', label: '¥500 · Food', at: 0, status: 'pending', error: null, raw: false, ops: [], ...patch })

beforeEach(() => {
  vi.clearAllMocks()
  outbox.resetOutbox()
})

describe('sync status', () => {
  it('shows nothing when every save is confirmed', () => {
    const { container } = render(<SyncStatus />)
    expect(container).toBeEmptyDOMElement()
  })

  it('counts saves still waiting to upload', () => {
    outbox.putItem(item())
    outbox.putItem(item({ key: 'k2' }))
    render(<SyncStatus />)
    expect(screen.getByText(/2 saves waiting to sync/)).toBeInTheDocument()
  })

  it('checks saves left over from the last session once signed in', () => {
    render(<SyncStatus />)
    expect(confirmEarlierSaves).toHaveBeenCalledWith('u1')
  })

  it('never lets a refused save look saved', () => {
    outbox.putItem(item({ status: 'failed', error: 'The server refused it.' }))
    render(<SyncStatus />)
    expect(screen.getByRole('alert')).toHaveTextContent('Not saved: ¥500 · Food')
    expect(screen.getByRole('alert')).toHaveTextContent('The server refused it.')
  })

  it('sends a refused save again on Try again', () => {
    outbox.putItem(item({ status: 'failed', error: 'x' }))
    render(<SyncStatus />)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(sendQueued).toHaveBeenCalledWith('k1')
  })

  it('drops a refused save on Discard', () => {
    outbox.putItem(item({ status: 'failed', error: 'x' }))
    render(<SyncStatus />)
    act(() => fireEvent.click(screen.getByRole('button', { name: 'Discard' })))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(outbox.outboxItems()).toHaveLength(0)
  })
})
