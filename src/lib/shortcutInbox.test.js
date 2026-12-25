import { describe, expect, it } from 'vitest'
import { importOps, inboxToExpense, makeShortcutKey, matchPayment, shortcutSetup } from './shortcutInbox'

const accounts = [
  { label: 'Rakuten Debit', country: 'JP' },
  { label: 'ICICI Debit', country: 'IN' },
]

describe('matching what was typed for payment', () => {
  it.each([
    ['Rakuten Debit', 'Rakuten Debit'],
    ['rakuten', 'Rakuten Debit'],
    ['  CASH ', 'Cash'],
    ['icici', 'ICICI Debit'],
    ['edenred', 'Edenred'],
  ])('reads "%s" as %s', (typed, method) => {
    expect(matchPayment(typed, accounts)).toEqual({ method, matched: true })
  })

  it('does not guess between two methods that both fit', () => {
    // "debit" is in both account names.
    expect(matchPayment('debit', accounts)).toEqual({ method: 'debit', matched: false })
  })

  it('keeps an unknown method as typed, flagged', () => {
    expect(matchPayment('PayPay', accounts)).toEqual({ method: 'PayPay', matched: false })
  })
})

describe('an inbox entry becoming an expense', () => {
  const at = new Date(2026, 10, 23, 12, 30)

  it('is a normal expense under Other, marked for a category', () => {
    expect(inboxToExpense({ amount: 500, item: ' Lunch ', payment: 'rakuten', at }, accounts)).toEqual({
      amount: 500,
      category: 'Other',
      country: 'JP',
      paymentMethod: 'Rakuten Debit',
      store: '',
      fromPlace: '',
      toPlace: '',
      note: 'Lunch',
      date: at,
      source: 'shortcut',
      needsCategory: true,
    })
  })

  it('takes the currency from the payment method', () => {
    expect(inboxToExpense({ amount: 250, payment: 'icici' }, accounts).country).toBe('IN')
    expect(inboxToExpense({ amount: 250, payment: 'upi' }, accounts).country).toBe('IN')
  })

  it('reads a Firestore timestamp, and falls back to now without one', () => {
    const ts = { toDate: () => at }
    expect(inboxToExpense({ amount: 1, at: ts }, accounts).date).toBe(at)
    const now = new Date(2026, 0, 1)
    expect(inboxToExpense({ amount: 1 }, accounts, now).date).toBe(now)
  })

  it('flags a payment it could not recognise', () => {
    expect(inboxToExpense({ amount: 1, payment: 'PayPay' }, accounts)).toMatchObject({
      paymentMethod: 'PayPay',
      paymentUnmatched: true,
    })
  })

  it('imports in one commit with a fixed id, so two devices cannot double it', () => {
    const ops = importOps({ id: 'abc', amount: 1, payment: 'cash' }, accounts)
    expect(ops.map((o) => [o.op, o.name, o.id])).toEqual([
      ['set', 'expenses', 'sc-abc'],
      ['delete', 'shortcutInbox', 'abc'],
    ])
  })
})

describe('the Shortcut setup', () => {
  it('makes a 64-character private key', () => {
    expect(makeShortcutKey()).toMatch(/^[0-9a-f]{64}$/)
    expect(makeShortcutKey()).not.toBe(makeShortcutKey())
  })

  it('gives the inbox address and a body that is valid once filled in', () => {
    const { url, body } = shortcutSetup({ projectId: 'proj', apiKey: 'API', uid: 'u1', key: 'k'.repeat(64) })
    expect(url).toBe(
      'https://firestore.googleapis.com/v1/projects/proj/databases/(default)/documents/users/u1/shortcutInbox?key=API'
    )
    const filled = body
      .replace('AMOUNT', '500')
      .replace('PRODUCT', 'Lunch')
      .replace('PAYMENT', 'rakuten')
      .replace('DATE', '2026-11-23T12:30:00+09:00')
    expect(JSON.parse(filled)).toEqual({
      fields: {
        amount: { doubleValue: 500 },
        item: { stringValue: 'Lunch' },
        payment: { stringValue: 'rakuten' },
        at: { timestampValue: '2026-11-23T12:30:00+09:00' },
        key: { stringValue: 'k'.repeat(64) },
      },
    })
  })
})
