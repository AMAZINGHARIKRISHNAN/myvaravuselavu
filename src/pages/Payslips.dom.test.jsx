// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'
import { renderPage, SETTINGS } from '../test/harness'
import ToastContainer from '../components/layout/ToastContainer'
import Payslips from './Payslips'

const { queueOps, records, settings } = vi.hoisted(() => ({ queueOps: vi.fn(), records: {}, settings: {} }))
vi.mock('../lib/firebase', () => ({ db: {}, auth: {}, app: {} }))
vi.mock('../lib/firestore', () => ({ queueOps }))
vi.mock('../hooks/useCollection', () => ({
  useCollection: (name) => ({ data: records[name] || [], loading: false, add: vi.fn(), update: vi.fn(), remove: vi.fn() }),
}))
vi.mock('../hooks/useSettings', () => ({ useSettings: () => ({ settings, loading: false, save: vi.fn() }) }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }))

// The Home salary-day card logged October's salary into MUFJ.
const homeSalary = { id: 'home', source: 'Salary', amount: 250000, account: 'MUFJ', note: '', date: new Date(2026, 9, 23, 12) }

beforeEach(() => {
  vi.clearAllMocks()
  Object.keys(records).forEach((k) => delete records[k])
  Object.keys(settings).forEach((k) => delete settings[k])
  Object.assign(settings, { ...SETTINGS, salaryDate: 25 })
  records.income = [homeSalary]
  // Never confirmed: the sheet must not wait for the server.
  queueOps.mockImplementation(() => ({ ids: ['x'], done: new Promise(() => {}) }))
})

const openManual = () => {
  renderPage(
    <>
      <Payslips />
      <ToastContainer />
    </>
  )
  fireEvent.click(screen.getByRole('button', { name: /type one in by hand/i }))
}
const netInput = () => screen.getByLabelText(/Take-home \(net\)/)

describe('typing a payslip by hand', () => {
  it('keeps a typed minus sign or trailing point while the number is on its way', () => {
    openManual()
    const amount = screen.getAllByPlaceholderText('0')[0]
    fireEvent.change(amount, { target: { value: '-' } })
    expect(amount).toHaveValue('-')
    fireEvent.change(amount, { target: { value: '-1' } })
    expect(amount).toHaveValue('-1')
    fireEvent.change(netInput(), { target: { value: '1.' } })
    expect(netInput()).toHaveValue('1.')
    fireEvent.change(netInput(), { target: { value: '1.5' } })
    expect(netInput()).toHaveValue('1.5')
  })
})

describe('saving a payslip', () => {
  it('joins the salary already logged that month instead of adding a second one', () => {
    openManual()
    fireEvent.change(screen.getByLabelText(/pay month/i), { target: { value: '2026-10' } })
    fireEvent.change(netInput(), { target: { value: '248000' } })
    expect(screen.getByText(/nothing is added twice/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /save oct 2026/i }))

    expect(queueOps).toHaveBeenCalledTimes(1)
    const [uid, ops] = queueOps.mock.calls[0]
    expect(uid).toBe('u1')
    expect(ops).toHaveLength(1)
    expect(ops[0]).toMatchObject({ op: 'update', name: 'income', id: 'home', data: { amount: 248000, account: 'MUFJ' } })
    // Closed straight away, with the upload still pending.
    expect(screen.queryByRole('button', { name: /save oct 2026/i })).not.toBeInTheDocument()
  })

  it('offers only yen accounts to pay a new salary into', () => {
    records.income = []
    openManual()
    const picker = screen.getByLabelText(/paid into/i)
    expect([...picker.options].map((o) => o.value)).toEqual(['MUFJ'])
  })

  it('keeps the sheet open and says so when the save cannot be queued', () => {
    queueOps.mockImplementation(() => {
      throw new Error('Too many changes')
    })
    openManual()
    fireEvent.change(netInput(), { target: { value: '248000' } })
    const save = screen.getByRole('button', { name: /^save /i })
    fireEvent.click(save)
    expect(screen.getByText(/could not save that payslip/i)).toBeInTheDocument()
    expect(save).toBeInTheDocument()
  })
})

// Invented figures, in the shape a payroll-portal slip is saved in.
const savedSlip = (id, period, { kind = 'salary', base = 250000, tax = 5000 } = {}) => ({
  id,
  source: kind === 'bonus' ? 'Work bonus' : 'Salary',
  amount: base - tax - 12000,
  date: new Date(Number(period.slice(0, 4)), Number(period.slice(5)) - 1, 25, 12),
  note: `Payslip ${kind === 'bonus' ? 'bonus ' : ''}${period}`,
  payslip: {
    kind,
    period,
    payments: [{ ja: kind === 'bonus' ? '賞与' : '基本給(月給者)', en: '', amount: base }],
    deductions: [
      { ja: '健康保険料', en: 'Health insurance', amount: 12000 },
      { ja: '所得税', en: '', amount: tax },
    ],
    attendance: [],
    totals: { gross: base, deductions: 12000 + tax, net: base - tax - 12000 },
  },
})

describe('the pay book', () => {
  const render = () =>
    renderPage(
      <>
        <Payslips />
        <ToastContainer />
      </>
    )

  it('sums the year, says what the government took, and lists every item in English', () => {
    records.income = [savedSlip('a', '2026-05'), savedSlip('b', '2026-06', { tax: 7000 }), savedSlip('c', '2026-06', { kind: 'bonus', base: 400000, tax: 30000 })]
    render()
    const year = screen.getByRole('region', { name: 'Pay in 2026' })
    expect(year).toHaveTextContent('¥900,000')
    expect(year).toHaveTextContent('¥78,000To the government')
    expect(year).toHaveTextContent('¥400,000Bonus (1)')
    const table = screen.getByRole('table')
    expect(table).toHaveTextContent('Base pay (monthly)')
    expect(table).toHaveTextContent('Income tax')
    expect(table).not.toHaveTextContent(/[\u3040-\u30ff\u3400-\u9fff]/)
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Item', 'May', 'Jun', 'Junbonus', 'Total'])
  })

  it('opens one item with its history', () => {
    records.income = [savedSlip('a', '2026-05'), savedSlip('b', '2026-06', { tax: 7000 })]
    render()
    fireEvent.click(screen.getByRole('button', { name: 'Income tax' }))
    const sheet = screen.getByRole('dialog')
    expect(sheet).toHaveTextContent('Tax')
    expect(sheet).toHaveTextContent('+¥2,000')
  })

  it('saves a bonus slip as a bonus, never over the salary', () => {
    records.income = [savedSlip('a', '2026-06')]
    render()
    fireEvent.click(screen.getByRole('button', { name: /type one in by hand/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Bonus' }))
    fireEvent.change(screen.getByLabelText(/pay month/i), { target: { value: '2026-06' } })
    fireEvent.change(screen.getAllByLabelText('Item')[0], { target: { value: 'Bonus' } })
    fireEvent.change(netInput(), { target: { value: '350000' } })
    fireEvent.click(screen.getByRole('button', { name: /save jun 2026 bonus/i }))
    const [, ops] = queueOps.mock.calls[0]
    expect(ops[0]).toMatchObject({ op: 'set', name: 'income', data: { source: 'Work bonus', amount: 350000 } })
    expect(ops[0].data.payslip).toMatchObject({ kind: 'bonus', payments: [], deductions: [] })
    expect(ops[1].name).toBe('windfalls')
  })

  it('stores an item typed in English under its Japanese term, so months line up', () => {
    records.income = []
    render()
    fireEvent.click(screen.getByRole('button', { name: /type one in by hand/i }))
    const amounts = screen.getAllByPlaceholderText('0')
    fireEvent.change(amounts[0], { target: { value: '250000' } })
    fireEvent.change(amounts[1], { target: { value: '5000' } })
    fireEvent.change(netInput(), { target: { value: '245000' } })
    fireEvent.click(screen.getByRole('button', { name: /^save /i }))
    const slip = queueOps.mock.calls[0][1][0].data.payslip
    expect(slip.payments).toEqual([{ ja: '基本給', en: 'Base pay', amount: 250000 }])
    expect(slip.deductions).toEqual([{ ja: '所得税', en: 'Income tax', amount: 5000 }])
  })
})
