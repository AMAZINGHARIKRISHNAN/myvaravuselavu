// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import CalendarCard from './CalendarCard'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 9, 31, 12))
})
afterEach(() => vi.useRealTimers())

describe('commute monthly rollover', () => {
  it('opens the new month and clears unsaved day selections without logging anything', () => {
    const onLogDays = vi.fn()
    render(<CalendarCard cfg={{ fare: 270 }} trips={[]} pendingClaimIds={new Set()} approvedClaimIds={new Set()}
      todayKey="2026-10-31" onOpenDay={vi.fn()} onLogDays={onLogDays} onLogFailed={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: '31' }))
    expect(screen.getByRole('button', { name: /OK.*mark 1 day/ })).toBeInTheDocument()
    vi.setSystemTime(new Date(2026, 10, 1, 9))
    act(() => document.dispatchEvent(new Event('visibilitychange')))
    expect(screen.getByText(/November 2026/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /OK.*mark/ })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }))
    expect(screen.getByText(/October 2026/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'This month' }))
    expect(screen.getByText(/November 2026/)).toBeInTheDocument()
    expect(onLogDays).not.toHaveBeenCalled()
  })
})
