import { describe, it, expect } from 'vitest'
import { buildActivityFeed } from './activity'

describe('buildActivityFeed', () => {
  const data = {
    expenses: [{ id: 'e1', amount: 500, category: 'Food', paymentMethod: 'Cash', date: new Date('2026-07-10') }],
    income: [{ id: 'i1', amount: 200000, source: 'Salary', date: new Date('2026-07-25') }],
    transfers: [{ id: 't1', amountSent: 50000, fee: 500, recipient: 'Parents', date: new Date('2026-07-20') }],
    recharges: [{ id: 'r1', amount: 3000, card: 'Pasmo', paidFrom: 'MUFJ', date: new Date('2026-07-05') }],
    withdrawals: [{ id: 'w1', account: 'MUFJ', amount: 10000, date: new Date('2026-07-22') }],
    officeItems: [{ id: 'o1', item: 'Taxi', amount: 1500, date: new Date('2026-07-18') }],
    passes: [{ id: 'p1', label: 'July pass', cost: 17000, startDate: new Date('2026-07-01'), date: new Date('2026-07-01') }],
    friendPurchases: [{ id: 'f1', item: 'Lunch', friend: 'Ravi', cost: 1200, date: new Date('2026-07-12') }],
    orders: [{ id: 'ord1', item: 'Shirt', store: 'Temu', cashPaid: 2000, date: new Date('2026-07-08') }],
    windfalls: [{ id: 'wf1', label: 'Pasmo refund', received: 56000, cost: 0, date: new Date('2026-07-27') }],
    cashCounts: [{ id: 'c1', stash: 'Wallet', total: 15000, date: new Date('2026-07-26') }],
  }

  it('merges every collection into one feed, newest first', () => {
    const feed = buildActivityFeed(data)
    expect(feed).toHaveLength(11) // one row per record above
    expect(feed[0].id).toBe('wf1'.replace('wf1', 'wf-wf1')) // 7/27 windfall is newest
    expect(feed.map((r) => r.date.getTime())).toEqual(
      [...feed.map((r) => r.date.getTime())].sort((a, b) => b - a)
    )
  })

  it('labels the money direction: out / in / move', () => {
    const byId = Object.fromEntries(buildActivityFeed(data).map((r) => [r.id, r]))
    expect(byId['e-e1'].tone).toBe('out') // expense
    expect(byId['i-i1'].tone).toBe('in') // income
    expect(byId['t-t1'].tone).toBe('out') // transfer out
    // The fee is taken out of the amount sent, never charged on top of it.
    expect(byId['t-t1'].amount).toBe(50000)
    expect(byId['r-r1'].tone).toBe('move') // bank → card
    expect(byId['w-w1'].tone).toBe('move') // bank → cash
    expect(byId['wf-wf1'].tone).toBe('in') // windfall gain
    expect(byId['c-c1'].tone).toBe('move') // cash count
  })

  it('treats a company card credit as money in, a normal top-up as a move', () => {
    const feed = buildActivityFeed({
      recharges: [
        { id: 'edenred', amount: 10000, card: 'Edenred', paidFrom: null, date: new Date('2026-07-16') },
        { id: 'self', amount: 3000, card: 'Pasmo', paidFrom: 'MUFJ', date: new Date('2026-07-17') },
      ],
    })
    expect(feed.find((r) => r.id === 'r-edenred').tone).toBe('in')
    expect(feed.find((r) => r.id === 'r-self').tone).toBe('move')
  })

  it('shows a shopping return as money in, an order as money out', () => {
    const feed = buildActivityFeed({
      orders: [
        { id: 'a', item: 'A', cashPaid: 2000, date: new Date('2026-07-01') },
        { id: 'b', item: 'B', status: 'returned', refundMoney: 2500, date: new Date('2026-07-02') },
      ],
    })
    expect(feed.find((r) => r.id === 'ord-a').tone).toBe('out')
    expect(feed.find((r) => r.id === 'ord-b').tone).toBe('in')
    expect(feed.find((r) => r.id === 'ord-b').amount).toBe(2500)
  })

  it('shows a hand-logged credit as money in and a debit as money out', () => {
    const feed = buildActivityFeed({
      accountEntries: [
        { id: 'a1', account: 'ICICI', direction: 'credit', amount: 1200, reason: 'Interest', country: 'IN', date: new Date('2026-07-20') },
        { id: 'a2', account: 'MUFJ', direction: 'debit', amount: 300, country: 'JP', date: new Date('2026-07-21') },
      ],
    })
    const credit = feed.find((r) => r.id === 'ae-a1')
    expect(credit.tone).toBe('in')
    expect(credit.title).toBe('Interest')
    expect(credit.detail).toBe('into ICICI')
    expect(credit.country).toBe('IN')
    const debit = feed.find((r) => r.id === 'ae-a2')
    expect(debit.tone).toBe('out')
    expect(debit.title).toBe('Money out')
  })

  it('drops records with no date and is empty on no input', () => {
    expect(buildActivityFeed({ expenses: [{ id: 'x', amount: 1 }] })).toHaveLength(0)
    expect(buildActivityFeed()).toEqual([])
  })
})

// The All-activity tab used to link every row to '/history' — the page it was
// already showing — so tapping an expense there did nothing. Rows now carry the
// record they came from, which is what lets the editor open in place.
describe('editable activity rows', () => {
  const expenses = [{ id: 'e1', amount: 900, category: 'Food', paymentMethod: 'Edenred', country: 'IN', date: new Date('2026-08-05'), note: 'sukesan udon' }]
  const income = [{ id: 'i1', amount: 300000, source: 'Salary', account: 'MUFJ', date: new Date('2026-08-01') }]

  it('marks expenses and income as editable and carries the record', () => {
    const feed = buildActivityFeed({ expenses, income })
    const expense = feed.find((r) => r.kind === 'Expense')
    const inc = feed.find((r) => r.kind === 'Income')
    expect(expense.edit).toBe('expense')
    expect(expense.record).toBe(expenses[0])
    expect(inc.edit).toBe('income')
    expect(inc.record).toBe(income[0])
  })

  it('leaves rows owned by another screen to link there', () => {
    const feed = buildActivityFeed({
      withdrawals: [{ id: 'w1', amount: 10000, account: 'MUFJ', date: new Date('2026-08-02') }],
    })
    expect(feed[0].edit).toBeUndefined()
    expect(feed[0].to).toBeTruthy()
  })

  // The row shows an amount, so it must show it in the currency the rest of the
  // app reads — the udon is yen because Edenred is yen.
  it('shows a card expense in yen even when the stored country says rupees', () => {
    const [row] = buildActivityFeed({ expenses })
    expect(row.country).toBe('JP')
  })
})

// History's "All" tab listed the same money twice: an order AND the expense it
// mirrors, a friend purchase AND the expense the entry sheet wrote with it.
describe('each movement of money appears once', () => {
  const d = (n) => new Date(2026, 7, n, 12)

  it('an order paid in cash shows as its expense, not twice', () => {
    const feed = buildActivityFeed({
      expenses: [{ id: 'x1', amount: 2000, category: 'Shopping', paymentMethod: 'Cash', orderId: 'o1', date: d(8) }],
      orders: [{ id: 'o1', item: 'Shirt', cashPaid: 2000, expenseId: 'x1', date: d(8) }],
    })
    expect(feed).toHaveLength(1)
    expect(feed[0].kind).toBe('Expense')
  })

  it('a refund that landed as income shows once', () => {
    const feed = buildActivityFeed({
      income: [{ id: 'i1', amount: 2000, source: 'Refund', orderId: 'o1', date: d(12) }],
      orders: [{ id: 'o1', item: 'Shirt', status: 'returned', refundMoney: 2000, refundIncomeId: 'i1', date: d(8) }],
    })
    expect(feed).toHaveLength(1)
    expect(feed[0].kind).toBe('Income')
  })

  it('a refund booked in a later month is not shown again on the order', () => {
    const feed = buildActivityFeed({
      orders: [{ id: 'o1', item: 'Shirt', status: 'returned', refundMoney: 2000, refundIncomeId: 'i9', date: d(8) }],
    })
    expect(feed).toHaveLength(0)
  })

  it('a refund still on its way is shown on the return', () => {
    const feed = buildActivityFeed({
      orders: [{ id: 'o1', item: 'Shirt', status: 'returned', refundMoney: 2000, refundIncomeId: null, date: d(8) }],
    })
    expect(feed[0]).toMatchObject({ kind: 'Return', tone: 'in' })
  })

  it('an order paid only with points is still listed', () => {
    const feed = buildActivityFeed({ orders: [{ id: 'o2', item: 'Mug', cashPaid: 0, expenseId: null, date: d(8) }] })
    expect(feed).toHaveLength(1)
  })

  it('a friend purchase from the entry sheet shows as its expense only', () => {
    const feed = buildActivityFeed({
      expenses: [{ id: 'x2', amount: 2400, category: 'Food', paymentMethod: 'MUFJ', date: d(9) }],
      friendPurchases: [
        { id: 'f1', item: 'Dinner', friend: 'Ravi', cost: 1200, expenseId: 'x2', date: d(9) },
        { id: 'f2', item: 'Dinner', friend: 'Kenji', cost: 1200, expenseId: 'x2', date: d(9) },
      ],
    })
    expect(feed.map((r) => r.kind)).toEqual(['Expense'])
  })

  it('a friend row with no expense behind it is still the only record, so it stays', () => {
    const feed = buildActivityFeed({ friendPurchases: [{ id: 'f3', item: 'Ticket', cost: 8000, date: d(9) }] })
    expect(feed).toHaveLength(1)
  })

  it('a link to an expense that no longer exists does not hide the row', () => {
    const feed = buildActivityFeed({ friendPurchases: [{ id: 'f4', item: 'Ticket', cost: 8000, expenseId: 'gone', date: d(9) }] })
    expect(feed).toHaveLength(1)
  })
})

describe('transfers in the feed, in their own currency', () => {
  const accounts = [
    { label: 'MUFJ', country: 'JP' },
    { label: 'ICICI', country: 'IN' },
    { label: 'NRE', country: 'IN' },
  ]
  const at = new Date(2026, 7, 10, 12)

  it('a remittance is yen out', () => {
    const [row] = buildActivityFeed({ transfers: [{ id: 't', amountSent: 100000, fromAccount: 'MUFJ', date: at }], accounts })
    expect(row).toMatchObject({ tone: 'out', country: 'JP', amount: 100000 })
  })

  it('a rupee move between your own accounts is a move, in rupees', () => {
    const [row] = buildActivityFeed({
      transfers: [{ id: 't', amountSent: 8335, fromAccount: 'ICICI', toAccount: 'NRE', date: at }],
      accounts,
    })
    expect(row).toMatchObject({ tone: 'neutral', country: 'IN', title: 'ICICI → NRE' })
  })

  it('rupees coming back to Japan are a move, shown in rupees', () => {
    const [row] = buildActivityFeed({
      transfers: [{ id: 't', amountSent: 30000, amountReceived: 52000, fromAccount: 'ICICI', toAccount: 'MUFJ', date: at }],
      accounts,
    })
    expect(row).toMatchObject({ tone: 'neutral', country: 'IN', amount: 30000 })
  })
})
