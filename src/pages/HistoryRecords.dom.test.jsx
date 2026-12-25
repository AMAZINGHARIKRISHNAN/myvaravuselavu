// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'
import { renderPage, SETTINGS, emptyCollection } from '../test/harness'
import { withinRange } from '../lib/dateRanges'

// History acting on the right records: a selection is only ever what is on
// screen, a delete takes its links along in one commit even after the month
// changed, rupee income reads as rupees, and a search result is scrolled to.

const { queued, data } = vi.hoisted(() => ({ queued: [], data: {} }))

vi.mock('../lib/firebase', () => ({ db: {}, auth: {}, app: {} }))
vi.mock('../lib/firestore', () => ({
  queueOps: (_uid, ops) => {
    queued.push(ops)
    return { ids: ops.map(() => null), done: Promise.resolve({ ok: true }) }
  },
}))
vi.mock('../hooks/useCollection', () => ({
  useCollection: (name, { dateRange, enabled = true } = {}) => ({
    ...emptyCollection(),
    data: enabled ? withinRange(data[name] || [], dateRange) : [],
  }),
}))
vi.mock('../hooks/useSettings', () => ({
  useSettings: () => ({ settings: SETTINGS, save: vi.fn(), loading: false }),
}))
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u1' } }),
  AuthProvider: ({ children }) => children,
}))

const { default: History } = await import('./History')
const { default: GlobalSearch } = await import('../components/layout/GlobalSearch')

const page = () => document.body.textContent.replace(/\s+/g, ' ')
const oct = (day) => new Date(2026, 9, day, 12)

beforeEach(() => {
  queued.length = 0
  for (const k of Object.keys(data)) delete data[k]
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 9, 20, 12))
  data.expenses = [
    { id: 'e1', amount: 3000, category: 'Food', paymentMethod: 'MUFJ', note: 'Dinner out', date: oct(15) },
    { id: 'e2', amount: 1200, category: 'Transport', paymentMethod: 'MUFJ', date: oct(15) },
    { id: 'e3', amount: 700, category: 'Food', country: 'IN', date: oct(14) },
  ]
  data.trips = [{ id: 't1', name: 'Fukuoka', startDate: oct(1) }]
})
afterEach(() => vi.useRealTimers())

describe('a selection is what is on screen', () => {
  // History opens on All; grouping onto a trip is for spending.
  const expensesTab = () => fireEvent.click(screen.getByRole('button', { name: 'Expenses' }))

  it('ends when the tab changes', () => {
    renderPage(<History />)
    expensesTab()
    fireEvent.click(screen.getByRole('button', { name: 'Select to group' }))
    fireEvent.click(screen.getByRole('checkbox', { name: /3,000/ }))
    expect(page()).toContain('1 selected')

    fireEvent.click(screen.getByRole('button', { name: 'All' }))
    // The All feed's rows are not expenses: no selection bar, no
    // "Pick the N with no card" offering feed ids.
    expect(page()).not.toContain('selected')
    expect(screen.queryByRole('button', { name: /Pick the \d+ with no card/ })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Expenses' }))
    expect(screen.getByRole('button', { name: 'Select to group' })).toBeTruthy()
    expect(page()).not.toContain('1 selected')
  })

  it('counts and writes only the picks a filter still shows', () => {
    renderPage(<History />)
    expensesTab()
    fireEvent.click(screen.getByRole('button', { name: 'Select to group' }))
    fireEvent.click(screen.getByRole('checkbox', { name: /3,000/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /1,200/ }))
    expect(page()).toContain('2 selected')

    fireEvent.click(screen.getByRole('button', { name: 'Filter, export, import' }))
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'Food' } })
    expect(page()).toContain('1 selected')

    fireEvent.click(screen.getByRole('button', { name: /Add to trip/ }))
    fireEvent.click(screen.getByRole('button', { name: /Fukuoka/ }))
    expect(queued).toEqual([[{ op: 'update', name: 'expenses', id: 'e1', data: { tripId: 't1' } }]])
  })
})

describe('deleting a record', () => {
  it('takes its links along in one commit, even after the month changed', () => {
    data.income = [{ id: 'i1', amount: 8000, source: 'Commute claim', claimId: 'c1', orderId: 'o1', date: oct(10) }]
    data.commuteClaims = [{ id: 'c1', status: 'paid', incomeId: 'i1' }]
    data.onlineOrders = [{ id: 'o1', refundIncomeId: 'i1', refundStatus: 'refunded' }]
    data.windfalls = [{ id: 'w1', incomeId: 'i1' }]
    data.officeReimbursements = []

    const { unmount } = renderPage(<History />)
    fireEvent.click(screen.getByRole('button', { name: 'Income' }))
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[0])
    // Off to another month while the Undo is still showing: the record is no
    // longer in the list on screen.
    fireEvent.change(screen.getByLabelText('History month'), { target: { value: '2026-09' } })
    expect(queued).toHaveLength(0)
    unmount() // leaving the page runs the pending delete

    expect(queued).toHaveLength(1)
    expect(queued[0]).toEqual([
      { op: 'delete', name: 'income', id: 'i1' },
      { op: 'update', name: 'onlineOrders', id: 'o1', data: { refundIncomeId: null, refundStatus: 'pending' } },
      {
        op: 'update',
        name: 'commuteClaims',
        id: 'c1',
        data: { status: 'approved', incomeId: null, receivedVia: null, paidAt: null, repaidEntryId: null, shortfallExpenseId: null },
      },
      { op: 'update', name: 'windfalls', id: 'w1', data: { incomeId: null } },
    ])
  })
})

describe('rupee income', () => {
  it('reads as rupees in its row and in the day total', () => {
    data.income = [{ id: 'i2', amount: 50000, source: 'Rent', account: 'ICICI', country: 'IN', date: oct(12) }]
    renderPage(<History />)
    fireEvent.click(screen.getByRole('button', { name: 'Income' }))
    expect(page()).toMatch(/₹50,000.*₹50,000/)
    expect(page()).not.toMatch(/¥50,000/)
  })
})

describe('opening a search result', () => {
  it('scrolls to the record and lights it up, clearing what would hide it', () => {
    const scrolled = vi.fn()
    Element.prototype.scrollIntoView = function scrollIntoView() {
      scrolled(this.id)
    }
    renderPage(
      <>
        <GlobalSearch />
        <History />
      </>,
      { route: '/history' }
    )
    // A search left in History's own box would hide the record.
    fireEvent.change(screen.getByLabelText('Search history'), { target: { value: 'zzz' } })
    fireEvent.click(screen.getByRole('button', { name: 'Search everything' }))
    fireEvent.change(screen.getByPlaceholderText(/Notes, stores, items/), { target: { value: 'Dinner out' } })
    fireEvent.click(screen.getByRole('button', { name: /Dinner out/ }))

    expect(scrolled).toHaveBeenCalledWith('rec-e1')
    expect(document.getElementById('rec-e1').dataset.focused).toBe('true')
    expect(screen.getByLabelText('Search history').value).toBe('')
    delete Element.prototype.scrollIntoView
  })
})
