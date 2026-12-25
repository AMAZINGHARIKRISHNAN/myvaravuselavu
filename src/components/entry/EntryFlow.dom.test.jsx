// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import EntryFlow from './EntryFlow'

// The real useQueuedSave runs here, so its double-tap guard is under test too.
// Only the write layer below it is replaced.
const { queueOps, toast } = vi.hoisted(() => ({ queueOps: vi.fn(), toast: vi.fn() }))
vi.mock('../../lib/firestore', () => ({ queueOps }))
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }))
vi.mock('../../hooks/useSettings', () => ({ useSettings: () => ({ settings: { accounts: [{ label: 'ICICI', country: 'IN' }] } }) }))
vi.mock('../../hooks/useCollection', () => ({ useCollection: () => ({ data: [], loading: false }) }))
vi.mock('../../context/ToastContext', () => ({ useToast: () => ({ toast }) }))
vi.mock('./ReceiptCapture', () => ({ default: () => null }))

const draft = { amount: 450, category: 'Food', paymentMethod: 'Edenred', country: 'JP', note: 'Lunch', date: new Date(2026, 9, 12) }
// The server never answers: the state of a phone on a train with no signal.
const neverConfirmed = () => ({ ids: ['e1'], done: new Promise(() => {}) })
const savedOps = (call = 0) => queueOps.mock.calls[call][1]

beforeEach(() => {
  vi.resetAllMocks()
  localStorage.clear()
  queueOps.mockImplementation(neverConfirmed)
})

describe('manual and prefilled entry', () => {
  it('writes nothing until confirmed and keeps the draft on save', () => {
    render(<EntryFlow initial={draft} onClose={vi.fn()} />)
    expect(queueOps).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Save expense' }))
    expect(queueOps).toHaveBeenCalledTimes(1)
    const [op] = savedOps()
    expect(op).toMatchObject({ op: 'set', name: 'expenses' })
    expect(op.data).toMatchObject({ amount: 450, category: 'Food', paymentMethod: 'Edenred', country: 'JP', note: 'Lunch' })
    expect(op.data.date).toBeInstanceOf(Date)
  })
  it('corrects a stale currency from a yen-only payment method', () => {
    render(<EntryFlow initial={{ ...draft, country: 'IN' }} onClose={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Save expense' }))
    expect(savedOps()[0].data).toMatchObject({ country: 'JP', paymentMethod: 'Edenred' })
  })
  it('keeps an Indian payment in rupees', () => {
    render(<EntryFlow initial={{ ...draft, paymentMethod: 'ICICI', country: 'IN' }} onClose={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Save expense' }))
    expect(savedOps()[0].data).toMatchObject({ country: 'IN', paymentMethod: 'ICICI', amount: 450 })
  })
  it('edits a linked group expense through one atomic commit', () => {
    render(<EntryFlow initial={{ ...draft, id: 'expense', groupEntryId: 'group' }} onClose={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Save expense' }))
    expect(queueOps).toHaveBeenCalledTimes(1)
    expect(savedOps().map((op) => [op.op, op.name, op.id])).toEqual([
      ['update', 'expenses', 'expense'], ['update', 'groupExpenses', 'group'],
    ])
  })
})

describe('opened with a read receipt', () => {
  const receipt = (more) => ({
    ok: true,
    record: { amount: 696, category: 'Food', store: 'Sample Mart', date: new Date(2026, 11, 20) },
    lineItems: [{ name: 'おにぎり', amount: 160 }],
    printedCurrency: 'JP',
    ...more,
  })

  it('lands on the card with the suggested one picked, and saves on confirm', () => {
    render(<EntryFlow receipt={receipt({ suggestedMethod: 'Cash' })} onClose={vi.fn()} />)
    expect(queueOps).not.toHaveBeenCalled()
    const cash = screen.getByRole('button', { name: /^Cash/ })
    expect(cash.className).toMatch(/bg-indigo-600/)
    fireEvent.click(cash)
    expect(screen.getByText('Read from the receipt')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Save expense' }))
    expect(savedOps()[0].data).toMatchObject({ amount: 696, category: 'Food', store: 'Sample Mart', paymentMethod: 'Cash', country: 'JP' })
  })

  it('takes rupees for cash when the receipt is printed in rupees', () => {
    render(<EntryFlow receipt={receipt({ suggestedMethod: 'Cash', printedCurrency: 'IN' })} onClose={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /^Cash/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Save expense' }))
    expect(savedOps()[0].data).toMatchObject({ paymentMethod: 'Cash', country: 'IN' })
  })

  it('still asks for the card when nothing suggests one', () => {
    render(<EntryFlow receipt={receipt()} onClose={vi.fn()} />)
    expect(screen.getByText('Payment method')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save expense' })).not.toBeInTheDocument()
  })
})

describe('a Shortcut entry fixed later', () => {
  it('clears its "set the category" mark when saved from the full form', () => {
    render(<EntryFlow initial={{ ...draft, id: 'sc-a1', category: 'Other', needsCategory: true, paymentUnmatched: true }} onClose={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Save expense' }))
    expect(savedOps()[0]).toMatchObject({ op: 'update', name: 'expenses', id: 'sc-a1' })
    expect(savedOps()[0].data).toMatchObject({ needsCategory: false, paymentUnmatched: false })
  })

  it('leaves ordinary entries without the field', () => {
    render(<EntryFlow initial={{ ...draft, id: 'e1' }} onClose={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Save expense' }))
    expect(savedOps()[0].data).not.toHaveProperty('needsCategory')
  })
})

describe('saving without waiting for the server', () => {
  it('closes and confirms at once, while the server has still not answered', () => {
    const onClose = vi.fn()
    const onSaved = vi.fn()
    render(<EntryFlow initial={draft} onClose={onClose} onSaved={onSaved} />)
    fireEvent.click(screen.getByRole('button', { name: 'Save expense' }))
    // No waitFor: all of this happens in the same tap.
    expect(onSaved).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('saved'))
  })
  it('saves once however many times Save is tapped', () => {
    const onClose = vi.fn() // the sheet stays mounted, so later taps still land
    render(<EntryFlow initial={draft} onClose={onClose} />)
    const button = screen.getByRole('button', { name: 'Save expense' })
    fireEvent.click(button)
    fireEvent.click(button)
    fireEvent.click(button)
    expect(queueOps).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(toast).toHaveBeenCalledTimes(1)
  })
  it('disables Save after the first tap', () => {
    render(<EntryFlow initial={draft} onClose={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Save expense' }))
    expect(screen.getByRole('button', { name: /Saving/ })).toBeDisabled()
  })
  it('stays open with the reason when the save is refused before sending', () => {
    queueOps.mockImplementationOnce(() => {
      throw new Error('Too many changes to save at once.')
    })
    const onClose = vi.fn()
    render(<EntryFlow initial={draft} onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: 'Save expense' }))
    expect(screen.getByText('Too many changes to save at once.')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
    // Nothing was handed over, so trying again is allowed.
    fireEvent.click(screen.getByRole('button', { name: 'Save expense' }))
    expect(queueOps).toHaveBeenCalledTimes(2)
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
