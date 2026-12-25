// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, fireEvent } from '@testing-library/react'
import { renderPage, emptyCollection } from '../../test/harness'

const { save, queueOps, state } = vi.hoisted(() => ({
  save: vi.fn(async () => {}),
  queueOps: vi.fn(() => ({ ids: [], done: Promise.resolve() })),
  state: { settings: {}, records: {}, loading: false },
}))
vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, app: {} }))
vi.mock('../../lib/firestore', () => ({ queueOps }))
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }))
vi.mock('../../hooks/useSettings', () => ({ useSettings: () => ({ settings: state.settings, save }) }))
vi.mock('../../hooks/useCollection', () => ({
  useCollection: (name) => ({ ...emptyCollection(), loading: state.loading, data: state.records[name] || [] }),
}))

const { default: MenuSettings } = await import('./MenuSettings')
const { default: OldRecords } = await import('./OldRecords')
const { default: MoreSheet } = await import('../layout/MoreSheet')

beforeEach(() => {
  vi.clearAllMocks()
  state.settings = {}
  state.records = {}
  state.loading = false
})

describe('choosing what the menu shows', () => {
  it('hides a page and brings it back', () => {
    renderPage(<MenuSettings />)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show Trips' }))
    expect(save).toHaveBeenCalledWith({ hiddenMenu: ['/trips'] })
  })

  it('brings a hidden page back', () => {
    state.settings = { hiddenMenu: ['/trips', '/notes'] }
    renderPage(<MenuSettings />)
    const trips = screen.getByRole('checkbox', { name: 'Show Trips' })
    expect(trips).not.toBeChecked()
    fireEvent.click(trips)
    expect(save).toHaveBeenCalledWith({ hiddenMenu: ['/notes'] })
  })

  it('takes hidden pages out of the menu but never Settings', () => {
    state.settings = { hiddenMenu: ['/transfers', '/house', '/commute', '/friends', '/review', '/tax', '/trips', '/settings'] }
    renderPage(<MoreSheet onClose={() => {}} />)
    expect(screen.queryByRole('link', { name: /Trips/ })).toBeNull()
    expect(screen.queryByText('Money')).toBeNull()
    expect(screen.getByRole('link', { name: /Notes/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Settings/ })).toBeInTheDocument()
  })
})

describe('fixing old records', () => {
  const pass = { id: 'p1', label: 'June pass', cost: 9000, paidFrom: 'MUFJ', startDate: new Date(2026, 5, 1) }

  it('is not there when nothing needs fixing, or before everything has loaded', () => {
    renderPage(<OldRecords />)
    expect(screen.queryByText('Fix old records')).toBeNull()
    state.records = { commutePasses: [pass] }
    state.loading = true
    renderPage(<OldRecords />)
    expect(screen.queryByText('Fix old records')).toBeNull()
  })

  it('writes nothing until tapped, then books it once', () => {
    state.records = { commutePasses: [pass] }
    renderPage(<OldRecords />)
    fireEvent.click(screen.getByRole('button', { name: /Fix old records/ }))
    expect(screen.getByText(/Spending goes up by .9,000/)).toBeInTheDocument()
    expect(screen.getByText('Your account balances stay the same.')).toBeInTheDocument()
    expect(queueOps).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Fix this' }))
    expect(queueOps).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Fix old records')).toBeNull()
  })
})
