// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen } from '@testing-library/react'
import { renderPage, SETTINGS, emptyCollection } from '../test/harness'
import { withinRange } from '../lib/dateRanges'
import History from './History'
import GlobalSearch from '../components/layout/GlobalSearch'

const { write, rows } = vi.hoisted(() => ({ write: vi.fn(), rows: [] }))
vi.mock('../lib/firebase', () => ({ db: {}, auth: {}, app: {} }))
vi.mock('../hooks/useCollection', () => ({ useCollection: (name, options = {}) => ({
  ...emptyCollection(), data: withinRange(name === 'expenses' ? rows : [], options.dateRange),
  add: write, remove: write, update: write,
}) }))
vi.mock('../hooks/useCollectionWriters', () => ({ useCollectionWriters: () => ({ add: write, remove: write, update: write }) }))
vi.mock('../hooks/useSettings', () => ({ useSettings: () => ({ settings: SETTINGS, loading: false, save: write }) }))
vi.mock('../hooks/useBatchOps', () => ({ useBatchOps: () => write }))

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 9, 31, 12))
  rows.splice(0, rows.length,
    { id: 'old', amount: 200, category: 'Food', paymentMethod: 'Cash', country: 'JP', note: 'September purchase', date: new Date(2026, 8, 15, 12) },
    { id: 'current', amount: 100, category: 'Food', paymentMethod: 'Cash', country: 'JP', note: 'October purchase', date: new Date(2026, 9, 15, 12) })
})
afterEach(() => vi.useRealTimers())

describe('monthly history and reset', () => {
  it('starts on this month while keeping older entries accessible', () => {
    renderPage(<History />)
    expect(screen.getByLabelText('History month')).toHaveValue('2026-10')
    expect(screen.getByText(/October purchase/)).toBeInTheDocument()
    expect(screen.queryByText(/September purchase/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'All dates' }))
    expect(screen.getByText(/September purchase/)).toBeInTheDocument()
    expect(screen.getByText(/October purchase/)).toBeInTheDocument()
  })
  it('resets the month and filters without deleting or changing records', () => {
    renderPage(<History />)
    fireEvent.change(screen.getByLabelText('History month'), { target: { value: '2026-09' } })
    expect(screen.getByText(/September purchase/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Reset month view' }))
    expect(screen.getByLabelText('History month')).toHaveValue('2026-10')
    expect(screen.getByText(/October purchase/)).toBeInTheDocument()
    expect(rows).toHaveLength(2)
    expect(write).not.toHaveBeenCalled()
  })
  it('switches to the month of a backdated entry', () => {
    renderPage(<History />)
    fireEvent.change(screen.getByLabelText('Log for a specific day'), { target: { value: '2026-09-15' } })
    expect(screen.getByLabelText('History month')).toHaveValue('2026-09')
    expect(screen.getByLabelText('Log for a specific day')).toHaveValue('2026-09-15')
    expect(screen.getByText(/September purchase/)).toBeInTheDocument()
    expect(write).not.toHaveBeenCalled()
  })
  it('starts a fresh month on waking and advances the default logging date', () => {
    renderPage(<History />)
    vi.setSystemTime(new Date(2026, 10, 1, 9))
    act(() => document.dispatchEvent(new Event('visibilitychange')))
    expect(screen.getByLabelText('History month')).toHaveValue('2026-11')
    expect(screen.getByLabelText('Log for a specific day')).toHaveValue('2026-11-01')
    expect(screen.queryByText(/October purchase/)).not.toBeInTheDocument()
    expect(rows).toHaveLength(2)
    expect(write).not.toHaveBeenCalled()
  })
  it('opens an older search result in its own month and still allows reset', () => {
    renderPage(<><GlobalSearch /><History /></>, { route: '/history' })
    fireEvent.click(screen.getByRole('button', { name: 'Search everything' }))
    fireEvent.change(screen.getByPlaceholderText(/Notes, stores, items/), { target: { value: 'September purchase' } })
    fireEvent.click(screen.getByRole('button', { name: /September purchase/ }))
    expect(screen.getByLabelText('History month')).toHaveValue('2026-09')
    expect(screen.getByText(/September purchase/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Reset month view' }))
    expect(screen.getByLabelText('History month')).toHaveValue('2026-10')
    expect(write).not.toHaveBeenCalled()
  })
})
