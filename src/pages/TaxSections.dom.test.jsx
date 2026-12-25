// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { renderPage, SETTINGS } from '../test/harness'
import ToastContainer from '../components/layout/ToastContainer'

// Overview, Payslips and Calculator against a small in-memory database. Every
// name, date, number and amount here is made up.

const { db, queueOps, vaultExistsOnServer } = vi.hoisted(() => {
  const db = {
    cols: {},
    listeners: new Set(),
    put(name, rows) {
      db.cols = { ...db.cols, [name]: rows }
      db.listeners.forEach((l) => l())
    },
  }
  // Applies queued writes the way the phone's offline copy would.
  const apply = (o) => {
    const rows = db.cols[o.name] || []
    if (o.op === 'set') db.put(o.name, [...rows.filter((r) => r.id !== o.id), { id: o.id || `new-${rows.length}`, ...o.data }])
    else if (o.op === 'delete') db.put(o.name, rows.filter((r) => r.id !== o.id))
    else {
      db.put(
        o.name,
        rows.map((r) => {
          if (r.id !== o.id) return r
          const next = { ...r, docs: { ...r.docs } }
          for (const [k, v] of Object.entries(o.data)) {
            if (k.startsWith('docs.')) next.docs[k.slice(5)] = v
            else next[k] = v
          }
          return next
        })
      )
    }
  }
  return {
    db,
    queueOps: vi.fn((_uid, ops) => {
      ops.forEach(apply)
      return { ids: ops.map((o) => o.id), done: Promise.resolve({ ok: true }) }
    }),
    vaultExistsOnServer: vi.fn(async () => false),
  }
})

vi.mock('../lib/firebase', () => ({ db: {}, auth: {}, app: {} }))
vi.mock('../lib/firestore', () => ({ queueOps, vaultExistsOnServer, fetchDocsOnce: vi.fn(async () => []) }))
vi.mock('../hooks/useCollection', async () => {
  const { useSyncExternalStore } = await import('react')
  const EMPTY = []
  const subscribe = (l) => {
    db.listeners.add(l)
    return () => db.listeners.delete(l)
  }
  return {
    useCollection: (name) => {
      const data = useSyncExternalStore(subscribe, () => db.cols[name] ?? EMPTY)
      return { data, loading: false, add: vi.fn(), update: vi.fn(), remove: vi.fn() }
    },
  }
})
vi.mock('../hooks/useSettings', () => ({ useSettings: () => ({ settings: SETTINGS, loading: false, save: vi.fn() }) }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }))

const { default: Tax } = await import('./Tax')
const { lockSession, openSession } = await import('../lib/tax/taxSession')
const { personRecord } = await import('../lib/tax/taxModel')

const show = () =>
  renderPage(
    <>
      <Tax />
      <ToastContainer />
    </>,
    { route: '/tax' }
  )
const tab = (name) => fireEvent.click(screen.getByRole('button', { name }))

// Twelve invented payslips: pay 300,000, insurance 45,000, income tax 6,000,
// rent 30,000.
const slip = (period, more = {}) => {
  const payments = [{ ja: '基本給', en: 'Base pay', amount: 300000 }]
  const deductions = [
    { ja: '健康保険料', en: 'Health insurance', amount: 15000 },
    { ja: '厚生年金保険料', en: 'Pension (employees)', amount: 30000 },
    { ja: '所得税', en: 'Income tax', amount: 6000 },
    { ja: '社宅使用料', en: 'Company housing rent', amount: 30000 },
  ]
  return { id: `i-${period}`, date: new Date(`${period}-25T12:00:00+09:00`), amount: 219000, account: 'MUFJ', payslip: { period, payments, deductions, totals: { gross: 300000, taxable: 300000, deductions: 81000, net: 219000 }, ...more } }
}
const YEAR = Array.from({ length: 12 }, (_, i) => slip(`2026-${String(i + 1).padStart(2, '0')}`))

const sent = (id, day, amount, extra = {}) => ({ id, date: new Date(`${day}T12:00:00+09:00`), amountSent: amount, fee: 0, fromAccount: 'MUFJ', fromCountry: 'JP', toCountry: 'IN', method: 'Wise', recipient: 'Parents', ...extra })

let key
beforeEach(async () => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-10T03:00:00Z'))
  key = await globalThis.crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  db.cols = { taxVault: [{ id: 'main', v: 1 }], taxPeople: [], transfers: [], taxFiles: [], taxPlans: [], income: [], taxDeadlines: [], taxCertificates: [] }
  openSession(key)
})
afterEach(() => {
  vi.useRealTimers()
  lockSession()
})

const addFather = async () => {
  const record = await personRecord({ nickname: 'Appa', relation: 'father', birth: '1968-05-10', incomeUnderLimit: { 2026: true } }, key)
  db.cols.taxPeople = [{ id: 'p1', ...record }]
}

describe('overview', () => {
  it('opens first and names the most urgent thing', async () => {
    await addFather()
    db.cols.income = YEAR
    db.cols.transfers = [sent('t1', '2026-03-10', 200000, { route: 'direct', taxPersonId: 'p1' })]
    show()
    const status = await screen.findByRole('region', { name: 'Status' })
    expect(status).toHaveTextContent('Appa: send ¥180,000 more by December 31')
    fireEvent.click(within(status).getByRole('button', { name: /open family/i }))
    expect(await screen.findByRole('article', { name: 'Appa' })).toBeInTheDocument()
  })

  it('shows the four figures as an estimate, counting only people who are ready', async () => {
    await addFather()
    db.cols.income = YEAR
    db.cols.transfers = [sent('t1', '2026-03-10', 200000, { route: 'direct', taxPersonId: 'p1' })]
    show()
    const tax = await screen.findByRole('region', { name: 'Tax this year' })
    expect(tax).toHaveTextContent('Total tax on 2026 income')
    expect(tax).toHaveTextContent('Resident tax from June 2027')
    expect(tax).toHaveTextContent('¥72,000 taken from pay so far')
    expect(tax).toHaveTextContent('Saved by family support¥0')
    expect(tax).toHaveTextContent(/Up to ¥[\d,]+ once everyone is ready/)
    expect(tax).toHaveTextContent('Estimate, from 12 payslips')
  })

  it('shows a progress bar toward the yearly minimum and where the pay went', async () => {
    await addFather()
    db.cols.income = YEAR
    db.cols.transfers = [sent('t1', '2026-03-10', 190000, { route: 'direct', taxPersonId: 'p1' })]
    show()
    const family = await screen.findByRole('region', { name: 'Family' })
    expect(within(family).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50')
    expect(family).toHaveTextContent('¥190,000 of ¥380,000 counted')
    const pay = screen.getByRole('region', { name: 'Where the pay went' })
    expect(pay).toHaveTextContent('Where ¥3,600,000 of pay went in 2026')
    expect(pay).toHaveTextContent('Take-home¥2,628,000')
    expect(pay).toHaveTextContent('Rent (company housing)¥360,000')
  })

  it('asks for payslips instead of showing made-up tax', async () => {
    show()
    expect(await screen.findByRole('region', { name: 'Tax this year' })).toHaveTextContent('Your tax figures appear here once the 2026 payslips are in.')
  })

  it('lists the dates with days left, and ticks one off', async () => {
    show()
    const dates = await screen.findByRole('region', { name: 'Deadlines' })
    expect(dates).toHaveTextContent('Last day to send money that counts for this year')
    expect(dates).toHaveTextContent('51 days left')
    expect(dates).toHaveTextContent('Payday: send family support and attach the receipt')
    fireEvent.click(within(dates).getByRole('button', { name: /mark done: last safe week/i }))
    expect(queueOps).toHaveBeenCalledWith('u1', [{ op: 'set', name: 'taxDeadlines', id: '2026-safe', data: { year: 2026, done: true, on: '2026-12-20' } }], { label: 'Reminder' })
    await waitFor(() => expect(within(dates).getByRole('button', { name: /show done \(1\)/i })).toBeInTheDocument())
  })

  it('adds a reminder of your own', async () => {
    show()
    const dates = await screen.findByRole('region', { name: 'Deadlines' })
    fireEvent.click(within(dates).getByRole('button', { name: 'Add' }))
    fireEvent.change(screen.getByLabelText('What'), { target: { value: 'Ask the bank for a receipt' } })
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-11-20' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(queueOps.mock.calls.at(-1)[1][0]).toMatchObject({ op: 'set', name: 'taxDeadlines', data: { year: 2026, custom: true, on: '2026-11-20', title: 'Ask the bank for a receipt' } })
  })
})

describe('payslips section', () => {
  it('adds up the year and says when a month is missing or a slip does not add up', async () => {
    db.cols.income = [...YEAR.slice(0, 10), slip('2026-11', { totals: { gross: 300000, taxable: 300000, deductions: 81000, net: 200000 } })]
    show()
    tab('Payslips')
    const section = await screen.findByRole('region', { name: 'Payslips 2026' })
    expect(section).toHaveTextContent('2026: 11 of 12 months')
    expect(section).toHaveTextContent('No payslip for Dec.')
    expect(section).toHaveTextContent('2026-11: pay minus deductions is not the net pay.')
    expect(within(section).getByRole('link', { name: /add or fix a payslip/i })).toHaveAttribute('href', '/payslips')
  })

  it('saves the tax certificate sealed and compares it with the payslips', async () => {
    db.cols.income = YEAR
    show()
    tab('Payslips')
    const section = await screen.findByRole('region', { name: 'Tax certificate' })
    fireEvent.click(within(section).getByRole('button', { name: /enter figures/i }))
    fireEvent.change(screen.getByLabelText(/^Pay 支払金額/), { target: { value: '3600000' } })
    fireEvent.change(screen.getByLabelText(/Income tax withheld/), { target: { value: '70000' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(queueOps).toHaveBeenCalled())
    const saved = queueOps.mock.calls.at(-1)[1][0]
    expect(saved).toMatchObject({ op: 'set', name: 'taxCertificates', id: '2026' })
    expect(JSON.stringify(saved.data)).not.toContain('3600000')
    await waitFor(() => expect(section).toHaveTextContent('Certificate ¥3,600,000 · payslips ¥3,600,000 · same'))
    expect(section).toHaveTextContent('Certificate ¥70,000 · payslips ¥72,000 · differs by ¥2,000')
  })
})

describe('calculator', () => {
  it('fills in from the payslips and labels the result an estimate', async () => {
    await addFather()
    db.cols.income = YEAR
    show()
    tab('Calculator')
    expect(await screen.findByLabelText('Yearly pay before deductions')).toHaveValue('3,600,000')
    expect(screen.getByLabelText('Social insurance paid in the year')).toHaveValue('540,000')
    const result = screen.getByRole('region', { name: 'Result' })
    expect(result).toHaveTextContent('Estimate')
    expect(result).toHaveTextContent('How was this calculated?')
    expect(result).toHaveTextContent('Taxable income, rounded down to 1,000')
  })

  it('changes the tax when a family member is unticked, and shows the cash each claim needs', async () => {
    await addFather()
    db.cols.income = YEAR
    show()
    tab('Calculator')
    const result = await screen.findByRole('region', { name: 'Result' })
    const withFather = result.textContent
    fireEvent.click(screen.getByRole('checkbox', { name: /Appa/ }))
    expect(result.textContent).not.toBe(withFather)
    const table = within(screen.getByRole('region', { name: 'Compare family claims' })).getByRole('table')
    expect(within(table).getByRole('row', { name: /^Nobody/ })).toHaveTextContent('¥0¥0')
    expect(within(table).getByRole('row', { name: /^Appa/ })).toHaveTextContent('¥380,000')
  })

  it('works with typed numbers when there are no payslips', async () => {
    show()
    tab('Calculator')
    expect(await screen.findByText('Type your yearly pay to see the result.')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Yearly pay before deductions'), { target: { value: '4,000,000' } })
    expect(screen.getByRole('region', { name: 'Result' })).toHaveTextContent('Total tax')
  })
})

describe('save more and learn', () => {
  it('shows the ways to save with your own numbers, and what never to do', async () => {
    db.cols.income = YEAR
    show()
    tab('Save more')
    expect(await screen.findByText(/never do this/i)).toBeInTheDocument()
    expect(screen.getAllByText(/hometown/i).length).toBeGreaterThan(0)
  })

  it('opens Learn without the vault', async () => {
    lockSession()
    db.cols.income = YEAR
    show()
    tab('Learn')
    expect(await screen.findByText(/sources/i)).toBeInTheDocument()
    expect(screen.queryByLabelText(/passphrase/i)).not.toBeInTheDocument()
  })
})
