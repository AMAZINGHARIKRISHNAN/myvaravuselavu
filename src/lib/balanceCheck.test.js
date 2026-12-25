import { describe, it, expect } from 'vitest'
import { balanceAt, balanceFix, checkBalances, pictureBalance, pointsCheck, pointsFix } from './balanceCheck'
import { accountBalance } from './balances'
import { planImport } from './statementPlan'
import { cleanReading } from './statementRead'
import { cardBalance } from './wallet'

const now = new Date(2026, 11, 20, 18)
const day = (d, h = 12) => new Date(2026, 11, d, h)
const accounts = [
  { id: 'a', label: 'MUFG', country: 'JP', openingBalance: 100000, openingBalanceAt: new Date(2026, 11, 1).toISOString() },
  { id: 'i', label: 'SBI India', country: 'IN', openingBalance: 5000, openingBalanceAt: new Date(2026, 11, 1).toISOString() },
]
const mufg = { label: 'MUFG', country: 'JP', kind: 'account' }
const pasmo = { label: 'Pasmo', country: 'JP', kind: 'card' }

let n = 0
const picture = (app, lines, balance = null) => ({ id: `b${n++}`, ...cleanReading({ app, confidence: 1, balance, lines }, { today: now }) })
const check = (pictures, data = {}, extra = {}) => {
  const groups = planImport({ pictures, data, settings: { accounts }, today: now, ...extra })
  return checkBalances(groups, { pictures, data, accounts, now })[pictures[0].app]
}

describe('pictureBalance', () => {
  const of = (...pictures) => pictureBalance(pictures)

  it('takes the figure beside the newest line, whichever way the list runs', () => {
    const lines = [{ amount: 1200, balance: 98800, date: '12-18' }, { amount: 500, balance: 100000, date: '12-17' }]
    expect(of(picture('mufg', lines))).toEqual({ date: '2026-12-18', amount: 98800 })
    expect(of(picture('mufg', [...lines].reverse()))).toEqual({ date: '2026-12-18', amount: 98800 })
  })

  it('works out the order inside one day from the balances', () => {
    const oldestFirst = [{ amount: 210, balance: 1790, date: '12-18' }, { amount: 180, balance: 1610, date: '12-18' }]
    expect(of(picture('pasmo', oldestFirst)).amount).toBe(1610)
  })

  it('uses the balance at the top when the lines have none', () => {
    expect(of(picture('mufg', [{ amount: 1200, date: '12-18' }], 98800))).toEqual({ date: '2026-12-18', amount: 98800 })
    expect(of(picture('mufg', [{ amount: 1200, date: '12-18' }]))).toBeNull()
  })

  it('joins overlapping pictures of one day, and says nothing when they do not touch', () => {
    const a = { amount: 100, balance: 700, date: '12-18' }
    const b = { amount: 200, balance: 800, date: '12-18' }
    const c = { amount: 300, balance: 1000, date: '12-18' }
    expect(of(picture('pasmo', [b, c]), picture('pasmo', [a, b])).amount).toBe(700)
    expect(of(picture('pasmo', [c]), picture('pasmo', [a]))).toBeNull()
  })
})

describe('balanceAt', () => {
  const expenses = [
    { id: '1', amount: 1000, paymentMethod: 'MUFG', date: day(10) },
    { id: '2', amount: 300, paymentMethod: 'MUFG', date: day(19) },
    { id: '3', amount: 200, paymentMethod: 'Pasmo', date: day(12) },
  ]

  it('agrees with the balances the rest of the app shows', () => {
    const recharges = [
      { id: 'r1', card: 'Pasmo', amount: 0, setTo: 900, date: day(5) },
      { id: 'r2', card: 'Pasmo', amount: 500, setTo: 2000, date: day(11) },
      { id: 'r3', card: 'Pasmo', amount: 3000, setTo: null, paidFrom: 'MUFG', date: day(13) },
    ]
    const data = { expenses, recharges }
    expect(balanceAt(mufg, day(21), data, accounts).amount).toBe(accountBalance(accounts[0], data, accounts))
    expect(balanceAt(pasmo, day(21), data, accounts).amount).toBe(cardBalance('Pasmo', recharges, expenses))
  })

  it('goes back in time past the moment the balance was set', () => {
    const late = [{ ...accounts[0], openingBalanceAt: day(20).toISOString() }]
    // ¥100,000 on the 20th, after ¥300 left on the 19th.
    expect(balanceAt(mufg, new Date(2026, 11, 19), { expenses }, late).amount).toBe(100300)
  })
})

describe('checkBalances', () => {
  const amazon = { amount: 2680, date: '12-15', text: 'Amazon', sign: '-', type: 'purchase', balance: 97320 }

  it('counts the ticked lines as if they were saved', () => {
    expect(check([picture('mufg', [amazon])])).toMatchObject({ diff: 0, picture: 97320, date: '2026-12-15', waiting: true })
  })

  it('leaves out what was logged after the last day on the picture', () => {
    const data = { expenses: [{ id: 'x', amount: 999, paymentMethod: 'MUFG', date: day(19) }] }
    expect(check([picture('mufg', [amazon])], data).diff).toBe(0)
  })

  it('names the record that is not on the picture', () => {
    const data = { expenses: [{ id: 'x', amount: 480, paymentMethod: 'MUFG', date: day(15), note: 'Coffee' }] }
    const found = check([picture('mufg', [amazon])], data)
    expect(found).toMatchObject({ diff: -480, waiting: true })
    expect(found.hint).toBe('“Coffee” (¥480, 15 Dec) is in the app but not on the picture.')
  })

  it('names the line that was left out', () => {
    const wise = { amount: 50000, date: '12-14', text: 'WISE', sign: '-', balance: 100000 }
    const found = check([picture('mufg', [{ ...amazon, balance: 47320 }, { ...wise, balance: 50000 }])])
    expect(found.diff).toBe(50000)
    expect(found.hint).toMatch(/“WISE” \(¥50,000, 14 Dec\) is on the picture but not in the app/)
  })

  it('counts both sides of a move between two pictures', () => {
    const pics = [
      picture('pasmo', [{ amount: 3000, date: '12-12', type: 'charge', balance: 3400 }]),
      picture('mufg', [{ amount: 3000, date: '12-12', text: 'モバイルパスモ', sign: '-', balance: 97000 }]),
    ]
    const data = { recharges: [{ id: 'r', card: 'Pasmo', amount: 0, setTo: 400, date: day(2) }] }
    const groups = planImport({ pictures: pics, data, settings: { accounts }, today: now })
    const found = checkBalances(groups, { pictures: pics, data, accounts, now })
    expect([found.mufg.diff, found.pasmo.diff]).toEqual([0, 0])
  })

  it('says when rupees were saved as UPI and so never left the account', () => {
    const data = { expenses: [{ id: 'u', amount: 350.5, country: 'IN', paymentMethod: 'UPI', date: day(15) }] }
    const found = check([picture('inbank', [{ amount: 350.5, date: '12-15', sign: '-', balance: 4649.5 }])], data)
    expect(found).toMatchObject({ diff: 350.5, waiting: false })
    expect(found.hint).toMatch(/1 of these is saved as “UPI”/)
  })

  it('has nothing to say without a balance or without an account', () => {
    expect(check([picture('mufg', [{ ...amazon, balance: null }])])).toBeUndefined()
    expect(check([picture('other', [amazon])])).toBeUndefined()
  })
})

describe('balanceFix', () => {
  it('starts an account from the day after the picture, so later records still count', () => {
    const data = { expenses: [
      { id: 'x', amount: 480, paymentMethod: 'MUFG', date: day(15) },
      { id: 'y', amount: 999, paymentMethod: 'MUFG', date: day(19) },
    ] }
    const pics = [picture('mufg', [{ amount: 480, date: '12-15', sign: '-', balance: 90000 }])]
    const groups = planImport({ pictures: pics, data, settings: { accounts }, today: now })
    const { mufg: found } = checkBalances(groups, { pictures: pics, data, accounts, now })
    const { ops, undo } = balanceFix(found, mufg, { data, accounts, now })
    const fixed = ops[0].data.accounts
    expect(accountBalance(fixed[0], data, fixed)).toBe(90000 - 999)
    expect(fixed[1]).toEqual(accounts[1])
    expect(checkBalances(groups, { pictures: pics, data, accounts: fixed, now }).mufg.diff).toBe(0)
    expect(undo([])[0].data.accounts).toEqual(accounts)
  })

  it('never dates a balance in the future', () => {
    const { ops } = balanceFix({ date: '2026-12-20', picture: 5, diff: 0 }, mufg, { accounts, now })
    expect(ops[0].data.accounts[0].openingBalanceAt).toBe(now.toISOString())
  })

  it('sets a card, also when it was set by hand after the picture', () => {
    const expenses = [{ id: 'e', amount: 210, paymentMethod: 'Pasmo', date: day(19) }]
    for (const setOn of [day(2), day(17), day(20, 9)]) {
      const data = { expenses, recharges: [{ id: 'r', card: 'Pasmo', amount: 0, setTo: 5000, date: setOn }] }
      const found = { date: '2026-12-18', picture: 1610, diff: balanceAt(pasmo, new Date(2026, 11, 19), data, accounts).amount - 1610 }
      const { ops, undo } = balanceFix(found, pasmo, { data, accounts, now })
      const recharges = [...data.recharges, { id: 'fix', ...ops[0].data }]
      // ¥1,610 on the 18th, and ¥210 spent on the 19th.
      expect(cardBalance('Pasmo', recharges, expenses)).toBe(1400)
      expect(undo(['fix'])).toEqual([{ op: 'delete', name: 'pasmoRecharges', id: 'fix' }])
    }
  })
})

describe('PayPay', () => {
  const withPayPay = [...accounts, { id: 'p', label: 'PayPay', country: 'JP', openingBalance: 1000, openingBalanceAt: new Date(2026, 11, 1).toISOString() }]
  const plan = (pictures, extra = {}) => planImport({ pictures, settings: { accounts: withPayPay }, today: now, ...extra })

  it('counts a ticked money back that changes a saved payment', () => {
    const paid = { id: 'e1', amount: 300, paymentMethod: 'PayPay', store: 'HELLO CYCLING', date: day(17), country: 'JP' }
    const pictures = [picture('paypay', [
      { amount: 300, date: '12-19', type: 'refund', shop: 'HELLO CYCLING' },
      { amount: 300, date: '12-17', type: 'purchase', shop: 'HELLO CYCLING' },
    ], 1000)]
    const data = { expenses: [paid] }
    const run = (edits) => checkBalances(plan(pictures, { data, edits }), { pictures, data, accounts: withPayPay, now }).paypay
    expect(run({}).diff).toBe(-300)
    expect(run({ [`${pictures[0].id}-0`]: { pick: true } }).diff).toBe(0)
  })

  it('compares PayPay Points with the picture, counting ticked lines', () => {
    const pictures = [{ id: 'pp', ...cleanReading({ app: 'paypay', confidence: 1, points: 500, lines: [{ amount: '15pt', date: '12-18', type: 'points' }] }, { today: now }) }]
    const data = { storePoints: [{ id: 's', store: 'PayPay', amount: 300, date: day(2) }, { id: 't', store: 'Temu', amount: 999, date: day(2) }] }
    const found = pointsCheck(plan(pictures, { data }), { pictures, data, accounts: withPayPay, now })
    expect(found).toEqual({ picture: 500, app: 315, diff: -185, waiting: true })
    expect(pointsFix(found, now)).toEqual([
      { op: 'set', name: 'storePoints', data: { store: 'PayPay', amount: 185, date: now, note: 'Set to match PayPay' } },
    ])
  })

  it('says nothing about points when no picture shows them', () => {
    const pictures = [picture('paypay', [{ amount: 100, date: '12-18', type: 'purchase' }])]
    expect(pointsCheck(plan(pictures), { pictures, accounts: withPayPay, now })).toBeNull()
  })
})
