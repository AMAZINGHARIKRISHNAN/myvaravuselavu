// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'
import { renderPage, emptyCollection } from '../test/harness'

const { queueOps, records } = vi.hoisted(() => ({ queueOps: vi.fn(), records: {} }))

vi.mock('../lib/firebase', () => ({ db: {}, auth: {}, app: {} }))
vi.mock('../lib/firestore', () => ({ queueOps }))
vi.mock('../hooks/useCollection', () => ({
  useCollection: (name) => ({ ...emptyCollection(), data: records[name] || [] }),
}))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }))

const { default: Notes } = await import('./Notes')

beforeEach(() => {
  vi.clearAllMocks()
  Object.keys(records).forEach((k) => delete records[k])
  // Offline: the server never answers.
  queueOps.mockImplementation((uid, ops) => ({ ids: ops.map((_, i) => `n${i}`), done: new Promise(() => {}) }))
})

// The first render pays for transforming the page; under full-suite load
// that alone can pass the default 5s.
describe('Notes offline', { timeout: 20000 }, () => {
  it('adds a note at once instead of hanging on "Saving…"', () => {
    renderPage(<Notes />)
    const box = screen.getByPlaceholderText(/write anything/i)
    fireEvent.change(box, { target: { value: 'Ask about the aircon' } })
    fireEvent.click(screen.getByRole('button', { name: /add note/i }))
    expect(queueOps).toHaveBeenCalledTimes(1)
    expect(queueOps.mock.calls[0][1][0]).toMatchObject({ op: 'set', name: 'notes', data: { text: 'Ask about the aircon', done: false } })
    expect(box.value).toBe('')
    expect(screen.queryByText('Saving…')).not.toBeInTheDocument()
  })

  it('ticks a note off through the outbox', () => {
    records.notes = [{ id: 'n1', text: 'Milk', done: false, pinned: false, date: new Date() }]
    renderPage(<Notes />)
    fireEvent.click(screen.getByRole('button', { name: /mark as done/i }))
    expect(queueOps.mock.calls[0][1]).toEqual([{ op: 'update', name: 'notes', id: 'n1', data: { done: true } }])
  })

  it('keeps the text when the phone cannot store the note', () => {
    queueOps.mockImplementationOnce(() => {
      throw new Error('nope')
    })
    renderPage(<Notes />)
    const box = screen.getByPlaceholderText(/write anything/i)
    fireEvent.change(box, { target: { value: 'Keep me' } })
    fireEvent.click(screen.getByRole('button', { name: /add note/i }))
    expect(box.value).toBe('Keep me')
  })
})
