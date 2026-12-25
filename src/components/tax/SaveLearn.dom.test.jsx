// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { rulesFor } from '../../lib/tax/rules'

// The Save more and Learn sub-tabs. All pay figures and dates are made up.

const { store, save } = vi.hoisted(() => {
  const store = { settings: { tax: { vaultHint: 'kept' } } }
  return { store, save: vi.fn(async () => {}) }
})
vi.mock('../../hooks/useSettings', () => ({ useSettings: () => ({ settings: store.settings, loading: false, save }) }))

const { default: SaveMoreTab } = await import('./SaveMoreTab')
const { default: LearnTab } = await import('./LearnTab')

const rules = rulesFor(2026)
const PAY = { gross: 4_500_000, socialInsurance: 650_000, dependents: ['specific', 'general', 'general'] }
const NO_PAY = { gross: 0, socialInsurance: 0, dependents: [] }
const amount = (text) => Number(text.replace(/[^\d]/g, ''))

beforeEach(() => {
  vi.clearAllMocks()
  store.settings = { tax: { vaultHint: 'kept' } }
})

describe('Save more', () => {
  it('shows the cards sorted by yearly saving, labelled as estimates', () => {
    render(<SaveMoreTab year={2026} rules={rules} input={PAY} />)
    const cards = screen.getAllByRole('article')
    expect(cards).toHaveLength(10)
    expect(cards[0]).toHaveAccessibleName('Family dependent deduction')
    expect(within(cards[0]).getByText('¥196,000')).toBeInTheDocument()
    expect(within(cards[0]).getByText(/Yearly saving · Estimate/)).toBeInTheDocument()
    const savings = cards.map((c) => within(c).queryByText(/Yearly saving · Estimate/)?.nextSibling?.textContent).filter(Boolean).map(amount)
    expect(savings.length).toBe(3)
    expect(savings).toEqual([...savings].sort((a, b) => b - a))
    expect(within(cards[0]).getByText(/Confirm with the tax office/)).toBeInTheDocument()
    expect(screen.queryByText(/after you add payslips/i)).not.toBeInTheDocument()
  })

  it('says the hometown donation is not a real tax cut', () => {
    render(<SaveMoreTab year={2026} rules={rules} input={PAY} />)
    const card = screen.getByRole('article', { name: 'Hometown tax donation' })
    expect(within(card).getByText(/NOT a real tax cut/)).toBeInTheDocument()
    expect(within(card).getByText(/Estimated safe limit/)).toBeInTheDocument()
  })

  it('keeps the details behind Show more', () => {
    render(<SaveMoreTab year={2026} rules={rules} input={PAY} />)
    const card = screen.getByRole('article', { name: 'iDeCo private pension' })
    expect(within(card).queryByText('Risk')).not.toBeInTheDocument()
    fireEvent.click(within(card).getByRole('button', { name: 'Show more' }))
    expect(within(card).getByText('Risk')).toBeInTheDocument()
    expect(within(card).getByText('Deadline')).toBeInTheDocument()
    expect(within(card).getByText(/check the rules for leaving Japan/)).toBeInTheDocument()
    expect(within(card).getByRole('link', { name: /official page/i })).toHaveAttribute('href', rules.saving.idecoMonthlyCap.sources[0])
    fireEvent.click(within(card).getByRole('button', { name: 'Show less' }))
    expect(within(card).queryByText('Risk')).not.toBeInTheDocument()
  })

  it('has the red Never do this list', () => {
    render(<SaveMoreTab year={2026} rules={rules} input={PAY} />)
    const never = screen.getByRole('region', { name: 'Never do this' })
    expect(within(never).getByRole('heading', { name: 'Never do this' })).toBeInTheDocument()
    expect(within(never).getAllByRole('listitem')).toHaveLength(5)
    expect(within(never).getByText(/one transfer for two people/i)).toBeInTheDocument()
    expect(within(never).getByText(/penalties and interest/)).toBeInTheDocument()
    expect(within(never).getByText(/permanent residency/)).toBeInTheDocument()
  })

  it('still shows the cards with no payslips, with a friendly note', () => {
    render(<SaveMoreTab year={2026} rules={rules} input={NO_PAY} />)
    expect(screen.getByText(/appear here after you add payslips for 2026/)).toBeInTheDocument()
    expect(screen.getAllByRole('article')).toHaveLength(10)
    expect(screen.queryByText(/Yearly saving · Estimate/)).not.toBeInTheDocument()
  })

  it('saves the arrival date under settings.tax and counts the five years', async () => {
    render(<SaveMoreTab year={2026} rules={rules} input={PAY} />)
    fireEvent.change(screen.getByLabelText('Day I arrived in Japan'), { target: { value: '2024-04-01' } })
    await waitFor(() => expect(save).toHaveBeenCalledWith({ tax: { vaultHint: 'kept', arrivalDate: '2024-04-01' } }))
    expect(screen.getByText(/5-year mark is 2029-04-01/)).toBeInTheDocument()
    const card = screen.getByRole('article', { name: '5-year rule' })
    expect(within(card).getByText('You can use this')).toBeInTheDocument()
  })

  it('reads a saved arrival date', () => {
    store.settings = { tax: { arrivalDate: '2019-01-15' } }
    render(<SaveMoreTab year={2026} rules={rules} input={PAY} />)
    expect(screen.getByLabelText('Day I arrived in Japan')).toHaveValue('2019-01-15')
    expect(within(screen.getByRole('article', { name: '5-year rule' })).getByText('Not for you now')).toBeInTheDocument()
  })

  it('renders nothing for a year with no rules', () => {
    const { container } = render(<SaveMoreTab year={2025} rules={null} input={PAY} />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('Learn', () => {
  const TITLES = [
    'How my payslip works',
    'Income tax brackets',
    'Salary deduction',
    'Basic deduction',
    'Resident tax and why it starts late',
    'Social insurance',
    'Year-end adjustment',
    'Tax certificate',
    'Tax return',
    'Dependents abroad',
    'Residency status',
    'Leaving Japan',
  ]

  it('lists every topic, closed, with its Japanese term', () => {
    render(<LearnTab year={2026} rules={rules} input={PAY} />)
    for (const title of TITLES) expect(screen.getByRole('button', { name: new RegExp(`^${title}`) })).toHaveAttribute('aria-expanded', 'false')
    for (const jp of ['給与所得控除', '基礎控除', '住民税', '年末調整', '源泉徴収票', '確定申告', '非永住者']) expect(screen.getByText(jp)).toBeInTheDocument()
    expect(screen.getByText(/扶養控除/)).toBeInTheDocument()
  })

  it('opens one topic at a time, with a picture, an example and a link', () => {
    render(<LearnTab year={2026} rules={rules} input={PAY} />)
    fireEvent.click(screen.getByRole('button', { name: /^Salary deduction/ }))
    const panel = screen.getByRole('region', { name: 'Salary deduction' })
    expect(within(panel).getByRole('figure')).toBeInTheDocument()
    expect(within(panel).getByText(/With your numbers · Estimate/)).toBeInTheDocument()
    // 4,500,000 of pay leaves 3,160,000 of salary income.
    expect(within(panel).getByText('¥3,160,000')).toBeInTheDocument()
    expect(within(panel).getByRole('link', { name: /official page/i })).toHaveAttribute('href', rules.incomeTax.salaryDeduction.sources[0])

    fireEvent.click(screen.getByRole('button', { name: /^Income tax brackets/ }))
    expect(screen.queryByRole('region', { name: 'Salary deduction' })).not.toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Income tax brackets' })).getByText('45%')).toBeInTheDocument()
  })

  it('uses a clearly labelled made-up example with no payslips', () => {
    render(<LearnTab year={2026} rules={rules} input={NO_PAY} />)
    fireEvent.click(screen.getByRole('button', { name: /^How my payslip works/ }))
    const panel = screen.getByRole('region', { name: 'How my payslip works' })
    expect(within(panel).getByText(/Made-up example/)).toBeInTheDocument()
    expect(within(panel).getByText('¥4,000,000')).toBeInTheDocument()
  })

  it('lists every rule with its year, source and the day it was checked', () => {
    render(<LearnTab year={2026} rules={rules} input={PAY} />)
    const sources = screen.getByRole('region', { name: 'Sources' })
    expect(within(sources).getByText('saving.hometownSelfPay')).toBeInTheDocument()
    expect(within(sources).getByText('incomeTax.brackets')).toBeInTheDocument()
    const rows = within(sources).getAllByRole('listitem')
    expect(rows.length).toBeGreaterThan(40)
    for (const row of rows) expect(row).toHaveTextContent(/Tax year 2026 · checked \d{4}-\d{2}-\d{2}/)
    expect(within(sources).getAllByRole('link', { name: rules.saving.refundYears.sources[0] }).length).toBeGreaterThan(0)
    expect(within(sources).getAllByText(/confirm with the tax office/i).length).toBeGreaterThan(0)
  })

  it('renders nothing for a year with no rules', () => {
    const { container } = render(<LearnTab year={2025} rules={null} input={PAY} />)
    expect(container).toBeEmptyDOMElement()
  })
})
