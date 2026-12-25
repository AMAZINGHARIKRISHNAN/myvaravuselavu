// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'

const state = vi.hoisted(() => ({}))
vi.mock('../../hooks/useSettings', () => ({
  useSettings: () => ({ settings: { accounts: [{ id: '1', label: 'MUFJ', country: 'JP' }] }, loading: false, save: vi.fn() }),
}))
vi.mock('../../hooks/useCollection', () => ({ useCollection: () => ({ data: state.expenses, loading: false }) }))
vi.mock('../../context/ToastContext', () => ({ useToast: () => ({ toast: vi.fn() }) }))
vi.mock('../../lib/imageCompress', () => ({ compressImage: async () => 'data:image/jpeg;base64,AAAA' }))
vi.mock('../../lib/ai', async (original) => ({
  ...(await original()),
  hasApiKey: () => state.key,
  ask: (...args) => state.ask(...args),
}))

const { default: ReceiptCapture } = await import('./ReceiptCapture')

const photo = async (container) => {
  const input = container.querySelector('input[type="file"]')
  await act(async () => fireEvent.change(input, { target: { files: [new File(['x'], 'r.jpg', { type: 'image/jpeg' })] } }))
}

beforeEach(() => {
  localStorage.clear()
  Object.assign(state, {
    key: true,
    expenses: [{ id: 'e', store: 'Sample Mart', paymentMethod: 'MUFJ', category: 'Food', amount: 500, date: new Date(2026, 11, 1) }],
    ask: vi.fn(async () => ({ merchant: 'Sample Mart', total: 696, date: '2026-12-20', currency: 'JPY', paidWith: null, confidence: 0.95 })),
  })
})

describe('the receipt button', () => {
  it('says where the photo goes before the first one, then remembers the yes', () => {
    const { container } = render(<ReceiptCapture onDraft={vi.fn()} />)
    const input = container.querySelector('input[type="file"]')
    const opened = vi.spyOn(input, 'click')
    fireEvent.click(screen.getByRole('button', { name: /snap a receipt/i }))
    expect(screen.getByText(/sent to Google’s Gemini/)).toBeInTheDocument()
    expect(opened).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'OK, take photo' }))
    expect(opened).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem('vs_ai_receipts')).toBe('on')
    fireEvent.click(screen.getByRole('button', { name: /snap a receipt/i }))
    expect(opened).toHaveBeenCalledTimes(2)
  })

  it('hands back a draft with the card you use at that shop, and writes nothing', async () => {
    localStorage.setItem('vs_ai_receipts', 'on')
    const onDraft = vi.fn()
    const { container } = render(<ReceiptCapture onDraft={onDraft} />)
    await photo(container)
    expect(state.ask.mock.calls[0][1]).toMatchObject({ feature: 'receipts', model: 'gemini-flash-lite-latest' })
    expect(onDraft.mock.calls[0][0]).toMatchObject({ ok: true, suggestedMethod: 'MUFJ', record: { amount: 696, store: 'Sample Mart' } })
  })

  it('says why when it cannot read one', async () => {
    localStorage.setItem('vs_ai_receipts', 'on')
    state.ask = vi.fn(async () => ({ confidence: 0 }))
    const { container } = render(<ReceiptCapture onDraft={vi.fn()} />)
    await photo(container)
    expect(screen.getByText(/No total could be read/)).toBeInTheDocument()
    state.ask = vi.fn(async () => {
      throw new Error('ai: This model is currently experiencing high demand.')
    })
    await photo(container)
    expect(screen.getByText(/Google is busy right now/)).toBeInTheDocument()
  })

  it('stays out of the sheet without a key', () => {
    state.key = false
    const { container } = render(<ReceiptCapture onDraft={vi.fn()} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('asks for the key on Home when there is none', () => {
    state.key = false
    const { container } = render(<ReceiptCapture variant="pill" onDraft={vi.fn()} />)
    expect(container.querySelector('input[type="file"]')).toHaveAttribute('capture', 'environment')
    fireEvent.click(screen.getByRole('button', { name: 'Scan receipt' }))
    expect(screen.getByLabelText(/Paste your Gemini key/)).toBeInTheDocument()
  })
})
