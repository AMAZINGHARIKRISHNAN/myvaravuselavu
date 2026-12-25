// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

// The model, the store and the writers are faked at the boundary. What is
// being tested is the sheet's flow: ask, show the draft, save only on confirm.
const commit = vi.fn(() => ({ ids: ['e1'], done: Promise.resolve({ ok: true }) }))
vi.mock('../../hooks/useQueuedSave', () => ({ useQueuedSave: () => commit }))
vi.mock('../../hooks/useSettings', () => ({
  useSettings: () => ({ settings: { accounts: [{ id: '1', label: 'MUFJ', country: 'JP' }] } }),
}))
vi.mock('../../hooks/useCollection', () => ({ useCollection: () => ({ data: [], loading: false }) }))
vi.mock('../../context/ToastContext', () => ({ useToast: () => ({ toast: vi.fn() }) }))

const ai = vi.hoisted(() => ({
  ask: vi.fn(),
  unavailableReason: vi.fn(() => null),
}))
vi.mock('../../lib/ai', () => ai)

const { default: DescribeSheet } = await import('./DescribeSheet')

const type = (text) => fireEvent.change(screen.getByLabelText('What happened'), { target: { value: text } })
const readIt = () => fireEvent.click(screen.getByRole('button', { name: /read it/i }))

beforeEach(() => {
  commit.mockClear()
  ai.ask.mockReset()
  ai.unavailableReason.mockReturnValue(null)
})

describe('DescribeSheet', () => {
  it('turns a sentence into a draft and saves only after confirming', async () => {
    ai.ask.mockResolvedValue({
      records: [{ kind: 'expense', amount: 1200, category: 'Food', paymentMethod: 'MUFJ', note: 'lunch', date: '2026-12-18' }],
    })
    const onClose = vi.fn()
    render(<DescribeSheet onClose={onClose} />)

    type('lunch 1200 with MUFJ yesterday')
    readIt()

    expect(await screen.findByText(/that reads as 1 record/i)).toBeInTheDocument()
    expect(ai.ask).toHaveBeenCalledWith(expect.stringContaining('lunch 1200 with MUFJ yesterday'), {
      json: true,
      feature: 'entry',
    })
    expect(commit).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: /save 1/i }))
    expect(commit).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalled()
  })

  it('says plainly when the feature is switched off, without calling the model', () => {
    ai.unavailableReason.mockReturnValue('Conversational entry is switched off. Turn it on in Settings → AI.')
    render(<DescribeSheet onClose={() => {}} />)
    type('coffee 450')
    readIt()
    expect(screen.getByRole('alert')).toHaveTextContent(/switched off/i)
    expect(ai.ask).not.toHaveBeenCalled()
  })

  it('explains a failed read instead of guessing', async () => {
    ai.ask.mockRejectedValue(new Error('ai: model busy'))
    render(<DescribeSheet onClose={() => {}} />)
    type('coffee 450')
    readIt()
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/model busy/i))
    expect(commit).not.toHaveBeenCalled()
  })

  it('asks for an amount when the reply has no records', async () => {
    ai.ask.mockResolvedValue({ records: [] })
    render(<DescribeSheet onClose={() => {}} />)
    type('went to the park')
    readIt()
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/no amounts found/i))
  })
})
