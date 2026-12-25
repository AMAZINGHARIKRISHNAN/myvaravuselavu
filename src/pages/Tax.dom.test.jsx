// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { renderPage, SETTINGS } from '../test/harness'
import ToastContainer from '../components/layout/ToastContainer'

// The Tax tab's Family screen against a small in-memory database. Every name,
// date, number and amount here is made up.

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
const { default: BankDetails } = await import('../components/tax/BankDetails')
const { createVault, isSealed } = await import('../lib/tax/vault')
const { lockSession, openSession } = await import('../lib/tax/taxSession')
const { personRecord } = await import('../lib/tax/taxModel')

const STRONG = 'Mango-river-quiet-42'
const ACCOUNT = '000987654321'

// The page opens on Overview; these tests are about the vault and Family.
const show = () => {
  const page = renderPage(
    <>
      <Tax />
      <ToastContainer />
    </>,
    { route: '/tax' }
  )
  fireEvent.click(screen.getByRole('button', { name: 'Family' }))
  return page
}

const testKey = () => globalThis.crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])

const sent = (id, day, amount, extra = {}) => ({
  id,
  date: new Date(`${day}T12:00:00+09:00`),
  amountSent: amount,
  fee: 0,
  fromAccount: 'MUFJ',
  fromCountry: 'JP',
  toCountry: 'IN',
  method: 'Wise',
  recipient: 'Parents',
  ...extra,
})

beforeEach(() => {
  vi.clearAllMocks()
  db.cols = { taxVault: [], taxPeople: [], transfers: [], taxFiles: [], taxPlans: [] }
  lockSession()
})
afterEach(() => {
  vi.useRealTimers()
  lockSession()
})

describe('the tax vault', () => {
  it('is set up with a strong passphrase, saved only as a wrapped key', async () => {
    show()
    expect(screen.getByRole('heading', { name: 'Tax' })).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(/^Passphrase/), { target: { value: 'short' } })
    fireEvent.change(screen.getByLabelText('Type it again'), { target: { value: 'short' } })
    fireEvent.click(screen.getByRole('button', { name: /create the vault/i }))
    await waitFor(() => expect(screen.getAllByText(/at least 12 characters/i).length).toBeGreaterThan(1))
    expect(queueOps).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText(/^Passphrase/), { target: { value: STRONG } })
    fireEvent.change(screen.getByLabelText('Type it again'), { target: { value: STRONG } })
    fireEvent.click(screen.getByRole('button', { name: /create the vault/i }))
    await screen.findByText(/no family members yet/i, {}, { timeout: 15000 })

    expect(vaultExistsOnServer).toHaveBeenCalledWith('u1')
    const [, ops] = queueOps.mock.calls[0]
    expect(ops[0]).toMatchObject({ op: 'set', name: 'taxVault', id: 'main' })
    expect(ops[0].data.iterations).toBeGreaterThanOrEqual(600000)
    expect(JSON.stringify(ops)).not.toContain(STRONG)
  }, 30000)

  it('refuses a wrong passphrase, opens with the right one, and locks again', async () => {
    const { meta } = await createVault(STRONG)
    db.cols.taxVault = [{ id: 'main', ...meta }]
    show()
    fireEvent.change(screen.getByLabelText('Vault passphrase'), { target: { value: 'Wrong-passphrase-00' } })
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }))
    await screen.findByText(/does not open the vault/i, {}, { timeout: 15000 })

    fireEvent.change(screen.getByLabelText('Vault passphrase'), { target: { value: STRONG } })
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }))
    await screen.findByText(/vault open/i, {}, { timeout: 15000 })

    fireEvent.click(screen.getByRole('button', { name: 'Lock' }))
    expect(screen.getByText(/tax vault locked/i)).toBeInTheDocument()
  }, 40000)

  it('warns 60 seconds before locking, and stays open when asked', async () => {
    db.cols.taxVault = [{ id: 'main', v: 1 }]
    vi.useFakeTimers()
    openSession(await testKey())
    show()
    expect(screen.queryByText(/locks in 60 seconds/i)).not.toBeInTheDocument()
    act(() => vi.advanceTimersByTime(4 * 60_000 + 1000))
    expect(screen.getByRole('alert')).toHaveTextContent(/locks in 60 seconds/i)
    fireEvent.click(screen.getByRole('button', { name: 'Stay unlocked' }))
    expect(screen.queryByText(/locks in 60 seconds/i)).not.toBeInTheDocument()
    act(() => vi.advanceTimersByTime(4 * 60_000 + 1000))
    expect(screen.getByText(/vault open/i)).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(61_000))
    expect(screen.getByText(/tax vault locked/i)).toBeInTheDocument()
  })

  it('says when a year has no checked rules, instead of using another year', () => {
    show()
    fireEvent.change(screen.getByLabelText('Tax year'), { target: { value: '2025' } })
    expect(screen.getByRole('alert')).toHaveTextContent('No checked tax rules for 2025')
  })
})

describe('family cards', () => {
  let key
  beforeEach(async () => {
    key = await testKey()
    db.cols.taxVault = [{ id: 'main', v: 1 }]
    openSession(key)
  })

  const addFather = async (extra = {}) => {
    const record = await personRecord(
      {
        nickname: 'Appa',
        relation: 'father',
        birth: '1968-05-10',
        incomeUnderLimit: { 2026: true },
        bank: { holder: 'Test Holder', bank: 'Sample Bank', ifsc: 'SAMP0001234', number: ACCOUNT, type: 'Savings' },
        ...extra,
      },
      key
    )
    db.cols.taxPeople = [{ id: 'p1', ...record }]
  }

  it('shows what was counted, what is still needed, and why others do not count', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-06-15T03:00:00Z'))
    await addFather()
    db.cols.transfers = [
      sent('t1', '2026-03-10', 200000, { fee: 2000, route: 'direct', taxPersonId: 'p1' }),
      sent('t2', '2026-04-10', 100000, { route: 'nre', taxPersonId: 'p1' }),
      sent('t3', '2026-05-01', 50000),
      // Rupees moved inside India: never in the review list.
      { id: 't4', date: new Date('2026-05-02T12:00:00+09:00'), amountSent: 9000, fromAccount: 'ICICI', toAccount: 'ICICI', fromCountry: 'IN', toCountry: 'IN' },
    ]
    show()
    const card = await screen.findByRole('article', { name: 'Appa' })
    expect(within(card).getByText('Needs action')).toBeInTheDocument()
    // The fee is left out unless the receipt shows it.
    expect(within(card).getByText('¥198,000 counted')).toBeInTheDocument()
    expect(within(card).getByText('¥182,000')).toBeInTheDocument()
    expect(within(card).getByText('¥26,000')).toBeInTheDocument()
    expect(within(card).getByText('Send ¥182,000 more by December 31')).toBeInTheDocument()
    expect(within(card).getByText(/proof likely to be rejected/i)).toBeInTheDocument()
    expect(within(card).getByText('Attach the relationship proof')).toBeInTheDocument()

    const review = screen.getByRole('region', { name: 'Transfers to review' })
    expect(within(review).getAllByRole('button')).toHaveLength(1)
    expect(within(review).getByText(/¥50,000/)).toBeInTheDocument()
  })

  it('never calls a plan "sent"', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-06-15T03:00:00Z'))
    await addFather({ docs: { relationship: 'f1', translation: 'not-needed' } })
    db.cols.taxPlans = [{ id: 'pl1', personId: 'p1', year: 2026, on: '2026-07-01', amount: 380000 }]
    show()
    const card = await screen.findByRole('article', { name: 'Appa' })
    expect(within(card).getByText(/2026-07-01 · ¥380,000/)).toBeInTheDocument()
    expect(within(card).getByText('¥0 counted')).toBeInTheDocument()
    expect(within(card).queryByText('Ready to claim')).not.toBeInTheDocument()
  })

  it('links a transfer to a person and a route, changing only tax fields', async () => {
    await addFather()
    db.cols.transfers = [sent('t3', '2026-05-01', 50000)]
    show()
    fireEvent.click(await screen.findByRole('button', { name: /2026-05-01 · ¥50,000/ }))
    const sheet = screen.getByRole('dialog', { name: 'Review transfer for tax' })
    fireEvent.change(within(sheet).getByLabelText(/who it was for/i), { target: { value: 'p1' } })
    fireEvent.change(within(sheet).getByLabelText(/how it was sent/i), { target: { value: 'direct' } })
    expect(within(sheet).getByText('Counts ¥50,000 for Appa in 2026')).toBeInTheDocument()
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))

    const [, ops] = queueOps.mock.calls.at(-1)
    expect(ops).toHaveLength(1)
    expect(ops[0]).toMatchObject({ op: 'update', name: 'transfers', id: 't3' })
    expect(ops[0].data).toMatchObject({ taxPersonId: 'p1', route: 'direct', taxOfficeConfirmed: null, taxIgnore: null })
    expect(ops[0].data).not.toHaveProperty('amountSent')
    expect(ops[0].data).not.toHaveProperty('date')
  })

  it('needs a date and a note before an NRE route counts', async () => {
    await addFather()
    db.cols.transfers = [sent('t3', '2026-05-01', 50000, { taxPersonId: 'p1' })]
    show()
    fireEvent.click(await screen.findByRole('button', { name: /2026-05-01 · ¥50,000/ }))
    const sheet = screen.getByRole('dialog', { name: 'Review transfer for tax' })
    fireEvent.change(within(sheet).getByLabelText(/how it was sent/i), { target: { value: 'nre' } })
    expect(within(sheet).getByText(/does not count: proof likely to be rejected/i)).toBeInTheDocument()
    fireEvent.click(within(sheet).getByLabelText(/tax office confirmed/i))
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    expect(within(sheet).getByText(/enter the date the tax office confirmed/i)).toBeInTheDocument()
    expect(queueOps).not.toHaveBeenCalled()

    fireEvent.change(within(sheet).getByLabelText('Date confirmed'), { target: { value: '2026-05-20' } })
    fireEvent.change(within(sheet).getByLabelText(/^Note/), { target: { value: 'Asked at the counter' } })
    expect(within(sheet).getByText('Counts ¥50,000 for Appa in 2026')).toBeInTheDocument()
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    expect(queueOps.mock.calls[0][1][0].data.taxOfficeConfirmed).toEqual({ on: '2026-05-20', note: 'Asked at the counter' })
  })

  it('saves a new person with the birth date and bank details encrypted', async () => {
    show()
    fireEvent.click(await screen.findByRole('button', { name: /add a family member/i }))
    const sheet = screen.getByRole('dialog', { name: 'Add a family member' })
    fireEvent.change(within(sheet).getByLabelText('Name you use'), { target: { value: 'Amma' } })
    fireEvent.change(within(sheet).getByLabelText('Relation'), { target: { value: 'mother' } })
    fireEvent.change(within(sheet).getByLabelText(/date of birth/i), { target: { value: '1971-08-20' } })
    fireEvent.change(within(sheet).getByLabelText('Account holder'), { target: { value: 'Test Holder' } })
    fireEvent.change(within(sheet).getByLabelText('Account number'), { target: { value: ACCOUNT } })
    fireEvent.change(within(sheet).getByLabelText('IFSC'), { target: { value: 'SAMP0001234' } })
    fireEvent.change(within(sheet).getByLabelText('Notes'), { target: { value: 'otp 1234' } })
    expect(within(sheet).getByRole('alert')).toHaveTextContent(/passwords, pins or otps/i)
    fireEvent.change(within(sheet).getByLabelText('Notes'), { target: { value: 'Main account' } })
    // A form being filled in is never written to the phone's storage.
    expect(JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage })).not.toContain(ACCOUNT)
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add' }))

    await waitFor(() => expect(queueOps).toHaveBeenCalled())
    const [, ops, opts] = queueOps.mock.calls[0]
    expect(opts.label).toBe('Family member')
    const data = ops[0].data
    expect(ops[0]).toMatchObject({ op: 'set', name: 'taxPeople' })
    expect(isSealed(data.birth)).toBe(true)
    expect(isSealed(data.bank)).toBe(true)
    expect(data.bankLast4).toBe('4321')
    const text = JSON.stringify(ops)
    for (const secret of [ACCOUNT, '1971-08-20', 'SAMP0001234', 'Test Holder', 'Main account']) expect(text).not.toContain(secret)
    expect(await screen.findByRole('article', { name: 'Amma' })).toBeInTheDocument()
  })
})

describe('bank details', () => {
  const bank = { holder: 'Test Holder', bank: 'Sample Bank', ifsc: 'SAMP0001234', number: ACCOUNT }

  it('shows the last 4 digits until asked, and hides the number again after 30 seconds', () => {
    vi.useFakeTimers()
    renderPage(<BankDetails bank={bank} name="Appa" />)
    expect(screen.getByText('•••• 4321')).toBeInTheDocument()
    expect(screen.queryByText(ACCOUNT)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: "Show Appa's account number" }))
    expect(screen.getByText(ACCOUNT)).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(30_000))
    expect(screen.queryByText(ACCOUNT)).not.toBeInTheDocument()
    expect(screen.getByText('•••• 4321')).toBeInTheDocument()
  })

  it('copies one field and clears the clipboard after 30 seconds', async () => {
    vi.useFakeTimers()
    let clip = ''
    const clipboard = {
      writeText: vi.fn(async (t) => {
        clip = t
      }),
      readText: vi.fn(async () => clip),
    }
    Object.defineProperty(globalThis.navigator, 'clipboard', { value: clipboard, configurable: true })
    renderPage(<BankDetails bank={bank} name="Appa" />)
    fireEvent.click(screen.getByRole('button', { name: 'Copy Account number' }))
    await act(async () => {})
    expect(clipboard.writeText).toHaveBeenCalledWith(ACCOUNT)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000)
    })
    expect(clipboard.writeText).toHaveBeenLastCalledWith('')
    expect(clip).toBe('')
  })
})
