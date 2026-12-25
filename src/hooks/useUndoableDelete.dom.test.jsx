// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { ToastProvider, useToastList } from '../context/ToastContext'
import { useUndoableDelete } from './useUndoableDelete'

function Toasts() {
  return (
    <ul>
      {useToastList().map((t) => (
        <li key={t.id}>{t.message}</li>
      ))}
    </ul>
  )
}

function Row({ remove }) {
  const { requestDelete } = useUndoableDelete(remove, 'Recurring item')
  return (
    <button type="button" onClick={() => requestDelete('r1')}>
      Delete
    </button>
  )
}

const App = ({ show = true, remove }) => (
  <ToastProvider>
    {show && <Row remove={remove} />}
    <Toasts />
  </ToastProvider>
)

afterEach(() => vi.useRealTimers())

describe('useUndoableDelete', () => {
  // Leaving the screen deletes at once — and used to leave the Undo toast up,
  // offering to bring back a record that was already gone.
  it('takes the Undo toast down when leaving the screen deletes for real', () => {
    const remove = vi.fn(() => Promise.resolve())
    const { rerender } = render(<App remove={remove} />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.getByText('Recurring item deleted')).toBeInTheDocument()

    rerender(<App show={false} remove={remove} />)
    expect(remove).toHaveBeenCalledWith('r1')
    expect(screen.queryByText('Recurring item deleted')).not.toBeInTheDocument()
  })

  // A refused delete was an unhandled rejection: the row came back unexplained.
  it('says so when the delete is refused', async () => {
    vi.useFakeTimers()
    const remove = vi.fn(() => Promise.reject(new Error('permission-denied')))
    render(<App remove={remove} />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await act(async () => {
      vi.advanceTimersByTime(5000)
    })
    expect(remove).toHaveBeenCalledTimes(1)
    expect(screen.getByText(/Couldn't delete recurring item/)).toBeInTheDocument()
  })
})
