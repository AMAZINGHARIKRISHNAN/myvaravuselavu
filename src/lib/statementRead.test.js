import { describe, it, expect } from 'vitest'
import { cleanReading, resolveDate, STATEMENT_PROMPT } from './statementRead'

const today = new Date(2026, 11, 20, 18)

describe('resolveDate', () => {
  it('reads every way a history writes a day', () => {
    expect(resolveDate('2026-12-18', today)).toBe('2026-12-18')
    expect(resolveDate('2026年12月8日', today)).toBe('2026-12-08')
    expect(resolveDate('１２/１８', today)).toBe('2026-12-18')
    expect(resolveDate('today', today)).toBe('2026-12-20')
    expect(resolveDate('yesterday', today)).toBe('2026-12-19')
  })

  it('puts a day that has not come yet in last year', () => {
    expect(resolveDate('12-28', today)).toBe('2025-12-28')
    expect(resolveDate('01-05', new Date(2027, 0, 3))).toBe('2026-01-05')
    // A misread year is corrected rather than saved in the future.
    expect(resolveDate('2036-12-18', today)).toBe('2026-12-18')
  })

  it('refuses what is not a day', () => {
    for (const bad of ['', null, '02-31', 'Dec', '13-40']) expect(resolveDate(bad, today)).toBeNull()
  })
})

describe('cleanReading', () => {
  const read = (line, app = 'mufg') => cleanReading({ app, confidence: 0.9, lines: [line] }, { today }).lines[0]

  it('reads amounts however they are written', () => {
    expect(read({ amount: '１，２００円' }).amount).toBe(1200)
    expect(read({ amount: '¥3,500' }).amount).toBe(3500)
    expect(read({ amount: -980 })).toMatchObject({ amount: 980, sign: '-' })
    expect(read({ amount: 500, sign: '＋' }).sign).toBe('+')
    // PayPay in English.
    expect(read({ amount: '1,234 yen' }, 'paypay').amount).toBe(1234)
    expect(read({ amount: '980 Yen' }, 'paypay').amount).toBe(980)
    expect(read({ amount: '300 pt' }, 'paypay').amount).toBe(300)
    expect(read({ amount: 'JPY 2,000' }).amount).toBe(2000)
  })

  it('marks a payment that was cancelled before it went through', () => {
    expect(read({ amount: '2,000 yen', status: 'Payment Canceled' }, 'paypay').cancelled).toBe(true)
    expect(read({ amount: '2,000 yen', struck: true }, 'paypay').cancelled).toBe(true)
    expect(read({ amount: '2,000円', status: '取消済み' }, 'paypay').cancelled).toBe(true)
    expect(read({ amount: '220 yen', status: 'Payment Completed', struck: false }, 'paypay')).not.toHaveProperty('cancelled')
    // Money coming back is a line of its own, not a cancelled one.
    expect(read({ amount: '500 yen', status: 'Refund Completed', type: 'refund' }, 'paypay')).not.toHaveProperty('cancelled')
  })

  it('drops a line with no readable amount', () => {
    expect(read({ amount: 0 })).toBeUndefined()
    expect(read({ amount: 'abc' })).toBeUndefined()
    expect(read({ amount: '12a4' })).toBeUndefined()
    expect(read(null)).toBeUndefined()
  })

  it('treats black and white text alike, for dark mode', () => {
    expect(read({ amount: 1, color: 'black' }).color).toBe('plain')
    expect(read({ amount: 1, color: 'white' }).color).toBe('plain')
    expect(read({ amount: 1, color: 'red' }).color).toBe('red')
    expect(read({ amount: 1, color: 'octarine' }).color).toBeNull()
  })

  it('turns half-width kana into the usual kind', () => {
    expect(read({ amount: 1, text: 'ﾛｰｿﾝ' }).text).toBe('ローソン')
  })

  it('returns nothing for a picture that is not a history', () => {
    expect(cleanReading({ app: 'other', confidence: 0.1, lines: [{ amount: 5 }] }).lines).toEqual([])
    expect(cleanReading(null)).toEqual({ app: 'other', lines: [], balance: null, why: 'none' })
    expect(cleanReading({ app: 'constructor', lines: 'x' })).toEqual({ app: 'other', lines: [], balance: null, why: 'none' })
  })

  it('keeps paise for rupees and reads the ways an Indian bank writes a figure', () => {
    expect(read({ amount: '₹1,20,000.50' }, 'inbank').amount).toBe(120000.5)
    expect(read({ amount: 'Rs. 350' }, 'upi').amount).toBe(350)
    expect(read({ amount: '1,250.00 Dr', balance: '98,750.25 Cr' }, 'inbank')).toMatchObject({ amount: 1250, sign: '-', balance: 98750.25 })
    expect(read({ amount: 500, sign: 'Cr' }, 'inbank').sign).toBe('+')
    expect(read({ amount: 1200.4 }).amount).toBe(1200) // yen has none
  })

  it('takes the direction only from what is printed', () => {
    const sign = (line) => read(line).sign
    expect(sign({ amount: '7,480円', color: 'red' })).toBeNull()
    expect(sign({ amount: '-260' })).toBe('-')
    expect(sign({ amount: '▲1,200' })).toBe('-')
    expect(sign({ amount: '−980円' })).toBe('-')
    expect(sign({ amount: '+5,000円' })).toBe('+')
    expect(sign({ amount: '3,000', mark: '出金' })).toBe('-')
    expect(sign({ amount: '3,000', mark: '入金' })).toBe('+')
    expect(sign({ amount: '350.50', mark: 'Withdrawal (Dr)' })).toBe('-')
    expect(sign({ amount: '350.50', mark: 'Deposit' })).toBe('+')
    expect(sign({ amount: '350.50', mark: 'null' })).toBeNull()
    expect(read({ amount: '▲1,200' }).amount).toBe(1200)
  })

  it('does not take an Indian phone recharge for loading a wallet', () => {
    expect(read({ amount: 299, type: 'charge' }, 'upi').type).toBe('other')
    expect(read({ amount: 5000, type: 'charge' }, 'paypay').type).toBe('charge')
  })

  it('goes by the currency when the app was named wrongly', () => {
    const app = (name, currency) => cleanReading({ app: name, currency, lines: [] }).app
    expect(app('other', 'INR')).toBe('inbank')
    expect(app('inbank', 'JPY')).toBe('other')
    expect(app('upi', 'INR')).toBe('upi')
    expect(app('mufg', 'JPY')).toBe('mufg')
  })

  it('reads the balance at the top of the screen', () => {
    expect(cleanReading({ app: 'mufg', balance: '¥143,200', lines: [] }).balance).toBe(143200)
    expect(cleanReading({ app: 'mufg', balance: '****', lines: [] }).balance).toBeNull()
  })

  it('asks for the colour and the balance, which decide the direction', () => {
    expect(STATEMENT_PROMPT).toMatch(/"color"/)
    expect(STATEMENT_PROMPT).toMatch(/残高/)
  })
})

describe('a Japanese history is never read as Indian', () => {
  it('turns an "Indian bank" with Japanese words into a yen history', () => {
    const read = cleanReading({ app: 'inbank', confidence: 1, lines: [{ amount: '3,000', date: '2026-12-16', text: '振替 ペイペイ' }] })
    expect(read.app).toBe('other')
    expect(read.lines[0].amount).toBe(3000)
  })

  it('keeps a real Indian bank as it is', () => {
    expect(cleanReading({ app: 'inbank', currency: 'INR', confidence: 1, lines: [{ amount: '₹350.50 Dr', text: 'UPI/DR/SWIGGY' }] }).app).toBe('inbank')
  })
})

describe('why a picture gave nothing', () => {
  it('tells lines with no readable amount from no list at all', () => {
    expect(cleanReading({ app: 'paypay', confidence: 1, lines: [{ amount: 'see details', text: 'Lawson' }] }).why).toBe('amounts')
    expect(cleanReading({ app: 'other', confidence: 0, lines: [] }).why).toBe('none')
    expect(cleanReading({ app: 'paypay', confidence: 1, lines: [{ amount: '380円' }] })).not.toHaveProperty('why')
  })
})
