// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, fireEvent, waitFor } from '@testing-library/react'
import { renderPage, SETTINGS, emptyCollection } from '../test/harness'

// The summary card, in the exact state that made it unreadable.
//
// Four equal tiles of jargon, in which the word "gave" appeared twice meaning
// opposite things — you paying a shop, and friends paying you back — under a
// headline reading "You have to give 131,080" sat directly above "gave
// 131,080". The one figure that matters day to day, what is still coming back,
// was the smallest type on the card.

const LEDGER = [
  // Paid in full, friend has paid back a little, most still outstanding.
  { id: 'p1', friend: 'Kenji', item: 'Concert tickets', country: 'JP', date: new Date(2026, 5, 14, 12),
    cost: 130000, paid: 130000, due: 130320, received: 320 },
  // Closed, and it broke exactly even.
  { id: 'p2', friend: 'Arun', item: 'Lunch', country: 'JP',
    cost: 1080, paid: 1080, due: 1080, received: 1080, closed: true },
]

vi.mock('../lib/firebase', () => ({ db: {}, auth: {}, app: {} }))
vi.mock('../hooks/useCollection', () => ({
  useCollection: (name) => ({ ...emptyCollection(), data: name === 'friendPurchases' ? LEDGER : [] }),
}))
vi.mock('../hooks/useCollectionWriters', () => ({ useCollectionWriters: () => emptyCollection() }))
vi.mock('../hooks/useSettings', () => ({
  useSettings: () => ({ settings: SETTINGS, save: vi.fn(), loading: false }),
}))
// Writes go through the outbox now (never waiting on the server); the ops each
// commit carries are what these tests read.
const batchOps = vi.fn()
vi.mock('../lib/firestore', () => ({
  queueOps: (_uid, ops) => {
    batchOps(ops)
    return { ids: ['new'], done: Promise.resolve({ ok: true }) }
  },
}))
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u1' }, loading: false, login: vi.fn(), logout: vi.fn() }),
  AuthProvider: ({ children }) => children,
}))

const { default: Friends } = await import('./Friends')

const card = () =>
  screen.getByText(/Friend ledger/).closest('div').textContent.replace(/\s+/g, ' ')

// The amber notice sits above the summary card, not inside it.
const page = () => document.body.textContent.replace(/\s+/g, ' ')

beforeEach(() => {
  vi.clearAllMocks()
  const backing = new Map()
  globalThis.localStorage = {
    getItem: (k) => (backing.has(k) ? backing.get(k) : null),
    setItem: (k, v) => backing.set(k, String(v)),
    removeItem: (k) => backing.delete(k),
  }
})

describe('the friend ledger says what each number is', () => {
  it('leads with what is still coming back', () => {
    renderPage(<Friends />)
    expect(card()).toContain('Still to come back to you')
    // 131,400 owed − 1,400 already paid back.
    expect(card()).toMatch(/¥130,000/)
    expect(card()).toMatch(/¥1,400 of ¥131,400 paid back so far/)
  })

  // The contradiction: "You have to give 131,080" above "gave 131,080".
  it('never says money is still to give when it has already gone', () => {
    renderPage(<Friends />)
    expect(card()).toContain('You have paid out')
    expect(card()).toContain('the full cost, nothing left to pay')
    expect(card()).not.toMatch(/You have to give/)
  })

  // "gave" meant you in one cell and your friends in the next.
  it('never uses one word for both sides of the ledger', () => {
    renderPage(<Friends />)
    expect(card()).not.toMatch(/\bgave\b/)
  })

  it('says what the projection means rather than naming a formula', () => {
    renderPage(<Friends />)
    expect(card()).toContain('If everyone pays up')
    expect(card()).toMatch(/\+¥320/)
    expect(card()).toContain('what you are ahead by once it is all settled')
    expect(card()).not.toMatch(/cash in minus cash out/)
  })

  it('mentions settled items only once something has closed', () => {
    renderPage(<Friends />)
    expect(card()).toMatch(/Settled so far/)
    expect(card()).toMatch(/across 1 closed item/)
  })

  // The figures are the same ones as before — this was a wording change.
  it('still reports the same totals', () => {
    renderPage(<Friends />)
    expect(card()).toMatch(/¥131,080/) // paid out: 130,000 + 1,080
    expect(card()).toMatch(/¥131,400/) // owed: 130,320 + 1,080
  })
})

// ---- Repairing the rows that never took the money out -----------------------
// The debt was recorded and the money never left. Collecting on one of these
// raises a balance that never fell, so the missing half has to be writable —
// under control, one row at a time, and never on its own initiative.
describe('recording the money that left, after the fact', () => {
  const open = () => fireEvent.click(screen.getByRole('button', { name: /Show the list/i }))

  it('counts and totals the rows with nothing behind them', () => {
    renderPage(<Friends />)
    // p1 has no expenseId; p2 is settled but also unfunded.
    expect(page()).toMatch(/purchases with no money movement recorded/i)
  })

  it('offers to record each one, and asks which account', () => {
    renderPage(<Friends />)
    open()
    fireEvent.click(screen.getAllByRole('button', { name: /Record the money leaving/i })[0])
    expect(screen.getByText(/Came out of:/i)).toBeInTheDocument()
    // Yen rows are offered yen accounts and cash, never the rupee account.
    expect(screen.getByRole('button', { name: 'MUFJ' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cash' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'ICICI' })).not.toBeInTheDocument()
  })

  it('writes the expense and the link together, dated when it happened', async () => {
    renderPage(<Friends />)
    open()
    fireEvent.click(screen.getAllByRole('button', { name: /Record the money leaving/i })[0])
    fireEvent.click(screen.getByRole('button', { name: 'MUFJ' }))

    await waitFor(() => expect(batchOps).toHaveBeenCalledTimes(1))
    const ops = batchOps.mock.calls[0][0]
    expect(ops.map((o) => o.name)).toEqual(['expenses', 'friendPurchases'])
    expect(ops[0].data).toMatchObject({ amount: 130000, paymentMethod: 'MUFJ', country: 'JP' })
    // The money left in the row's month, not this one.
    expect(ops[0].data.date).toEqual(LEDGER[0].date)
    expect(ops[1].data(['new'])).toEqual({ expenseId: 'new' })
  })

  it('writes nothing until an account is chosen', () => {
    renderPage(<Friends />)
    open()
    fireEvent.click(screen.getAllByRole('button', { name: /Record the money leaving/i })[0])
    expect(batchOps).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }))
    expect(batchOps).not.toHaveBeenCalled()
  })

  it('says plainly that nothing moves on its own', () => {
    renderPage(<Friends />)
    expect(page()).toMatch(/Nothing changes until you choose an account/i)
    expect(page()).toMatch(/lands in that month rather than this one/i)
  })
})

// ---- A repayment is one commit ------------------------------------------------
// The credit on the account used to be written only after the row update came
// back: offline it could be lost, and trying again added `received` twice.
describe('recording a repayment', () => {
  it('writes the received amount and the account credit together', () => {
    renderPage(<Friends />)
    fireEvent.click(screen.getByRole('button', { name: 'Record payment' }))
    fireEvent.click(screen.getByRole('button', { name: 'MUFJ' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add payment' }))

    expect(batchOps).toHaveBeenCalledTimes(1)
    const ops = batchOps.mock.calls[0][0]
    expect(ops).toHaveLength(2)
    expect(ops[0]).toEqual({ op: 'update', name: 'friendPurchases', id: 'p1', data: { received: 130320 } })
    expect(ops[1]).toMatchObject({
      op: 'set',
      name: 'accountEntries',
      data: { direction: 'credit', account: 'MUFJ', amount: 130000, country: 'JP' },
    })
  })

  it('settles every open item and credits the account in one commit', () => {
    renderPage(<Friends />)
    fireEvent.click(screen.getByRole('button', { name: /Settle up with Kenji/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Add payment' }))

    expect(batchOps).toHaveBeenCalledTimes(1)
    expect(batchOps.mock.calls[0][0].map((o) => o.name)).toEqual(['friendPurchases', 'accountEntries'])
  })
})

// ---- The rows come first --------------------------------------------------------
describe('the page leads with the rows, not with chrome', () => {
  it('keeps filters and CSV one tap away instead of in front of the rows', () => {
    renderPage(<Friends />)
    expect(screen.queryByRole('button', { name: /Export CSV/ })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Filters, friends and CSV' }))
    expect(screen.getByRole('button', { name: /Export CSV/ })).toBeInTheDocument()
    expect(screen.getByLabelText('Friend')).toBeInTheDocument()
    expect(page()).toMatch(/By friend/)
  })

  it('shows who to collect from inside the summary', () => {
    renderPage(<Friends />)
    expect(card()).toMatch(/Kenji/)
    expect(screen.getByRole('button', { name: /Settle up with Kenji/ })).toBeInTheDocument()
  })
})
