// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import SourceHistorySheet from './SourceHistorySheet'

function Where() {
  const { pathname, state } = useLocation()
  return <p>{`at ${pathname} for ${state?.importFor} with ${state?.files?.length} files`}</p>
}

const sheet = (name, onClose = vi.fn()) =>
  render(
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<SourceHistorySheet source={{ name, country: 'JP' }} data={{}} onClose={onClose} />} />
        <Route path="/import" element={<Where />} />
      </Routes>
    </MemoryRouter>
  )

beforeEach(() => localStorage.clear())

describe('an account’s history', () => {
  it('takes its screenshots or PDF right here, and opens Import reading them', () => {
    const onClose = vi.fn()
    sheet('PayPay', onClose)
    expect(screen.getByText(/Nothing logged with PayPay yet. Upload its history above/)).toBeInTheDocument()
    expect(screen.getByText(/sent to Google’s Gemini/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Upload PayPay screenshot or PDF' })).toBeInTheDocument()
    const input = screen.getByLabelText('PayPay screenshots or PDF')
    expect(input).toHaveAttribute('accept', 'image/*,application/pdf')
    const files = [new File(['x'], '1.png', { type: 'image/png' }), new File(['y'], '2.png', { type: 'image/png' })]
    fireEvent.change(input, { target: { files } })
    expect(screen.getByText('at /import for PayPay with 2 files')).toBeInTheDocument()
    expect(onClose).toHaveBeenCalled()
    expect(localStorage.getItem('vs_ai_statements')).toBe('on')
  })

  it('has nothing to upload for cash or a company card', () => {
    sheet('Cash')
    expect(screen.queryByRole('button', { name: /Upload/ })).toBeNull()
  })
})
