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

const { default: Trips } = await import('./Trips')

// What Firestore hands back for a stored date: an object with toDate(), which
// `new Date(...)` cannot read.
const timestamp = (d) => ({ seconds: Math.floor(d.getTime() / 1000), nanoseconds: 0, toDate: () => d })

beforeEach(() => {
  vi.clearAllMocks()
  Object.keys(records).forEach((k) => delete records[k])
  // Never confirmed by the server: nothing on screen may wait for it.
  queueOps.mockImplementation((uid, ops) => ({ ids: ops.map((_, i) => `id${i}`), done: new Promise(() => {}) }))
})

// The first render pays for transforming the page; under full-suite load
// that alone can pass the default 5s.
describe('Trips', { timeout: 20000 }, () => {
  it('shows stored dates instead of "Invalid Date"', () => {
    const start = new Date(2026, 8, 10, 12)
    const end = new Date(2026, 8, 13, 12)
    records.trips = [{ id: 't1', name: 'Osaka', startDate: timestamp(start), endDate: timestamp(end), date: timestamp(start) }]
    const { container } = renderPage(<Trips />)
    expect(container.textContent).not.toContain('Invalid Date')
    expect(container.textContent).toContain(start.toLocaleDateString())
    expect(container.textContent).toContain(end.toLocaleDateString())
  })

  it('saves a new trip without waiting for the server', () => {
    renderPage(<Trips />)
    fireEvent.click(screen.getByRole('button', { name: /new trip/i }))
    fireEvent.change(screen.getByPlaceholderText(/osaka/i), { target: { value: 'Kyoto' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add trip' }))
    expect(queueOps).toHaveBeenCalledTimes(1)
    expect(queueOps.mock.calls[0][1][0]).toMatchObject({ op: 'set', name: 'trips', data: { name: 'Kyoto', endDate: null } })
    expect(screen.queryByRole('button', { name: 'Add trip' })).not.toBeInTheDocument()
  })

  it('keeps the form open and says why when the save is refused on the phone', () => {
    queueOps.mockImplementationOnce(() => {
      throw new Error('Too many changes to save at once')
    })
    renderPage(<Trips />)
    fireEvent.click(screen.getByRole('button', { name: /new trip/i }))
    fireEvent.change(screen.getByPlaceholderText(/osaka/i), { target: { value: 'Kyoto' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add trip' }))
    expect(screen.getByText(/too many changes/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add trip' })).toBeInTheDocument()
  })

  it('ends a running open-ended trip today with one tap', () => {
    const now = new Date()
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 2, 12)
    records.trips = [{ id: 't1', name: 'India', startDate: timestamp(start), endDate: null, date: timestamp(start) }]
    renderPage(<Trips />)
    fireEvent.click(screen.getByRole('button', { name: /india/i }))
    fireEvent.click(screen.getByRole('button', { name: /end trip today/i }))
    expect(queueOps).toHaveBeenCalledTimes(1)
    const [op] = queueOps.mock.calls[0][1]
    expect(op).toMatchObject({ op: 'update', name: 'trips', id: 't1' })
    expect(op.data.endDate.toDateString()).toBe(now.toDateString())
  })
})
