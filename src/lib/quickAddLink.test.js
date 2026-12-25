import { describe, expect, it } from 'vitest'
import { parseQuickAdd, returnAfterLogin } from './quickAddLink'

const accounts = [{ label: 'Rakuten Debit', country: 'JP' }, { label: 'ICICI Debit', country: 'IN' }]
const read = (search) => parseQuickAdd(search, { accounts })

describe('reading a quick-add link', () => {
  it('fills in amount, note, category and payment method', () => {
    expect(read('?amount=500&note=lunch&category=Food&payment=Cash')).toEqual({
      draft: { amount: 500, note: 'lunch', category: 'Food', paymentMethod: 'Cash' },
      problems: [],
      error: null,
    })
  })

  it('matches category and payment method whatever the case or spacing', () => {
    const { draft } = read('?amount=500&category=%20food%20&payment=rakuten%20debit')
    expect(draft).toMatchObject({ category: 'Food', paymentMethod: 'Rakuten Debit' })
  })

  it('also accepts "method" for the payment method', () => {
    expect(read('?amount=500&method=edenred').draft.paymentMethod).toBe('Edenred')
  })

  it('reads amounts written with commas, decimals or a currency sign', () => {
    expect(read('?amount=1,200').draft.amount).toBe(1200)
    expect(read('?amount=99.50').draft.amount).toBe(99.5)
    expect(read('?amount=%C2%A5500').draft.amount).toBe(500) // ¥500
  })

  it.each([
    ['negative', '-500'],
    ['zero', '0'],
    ['not a number', 'abc'],
    ['a number with junk', '500abc'],
    ['too many decimals', '1.234'],
    ['absurdly large', '999999999999'],
    ['written in exponent form', '1e5'],
  ])('refuses an amount that is %s, filling in nothing', (_, amount) => {
    const result = read(`?amount=${encodeURIComponent(amount)}&category=Food`)
    expect(result.draft).toBeNull()
    expect(result.error).toMatch(/not a positive number/)
  })

  it('drops an unknown category and says so', () => {
    const result = read('?amount=500&category=Lunchy')
    expect(result.draft).toEqual({ amount: 500 })
    expect(result.problems).toEqual([expect.stringMatching(/"Lunchy" is not one of your categories/)])
  })

  it('drops an unknown payment method and says so', () => {
    const result = read('?amount=500&payment=Bitcoin')
    expect(result.draft).toEqual({ amount: 500 })
    expect(result.problems[0]).toMatch(/"Bitcoin" is not one of your payment methods/)
  })

  it('treats a missing or blank amount as "ask me"', () => {
    expect(read('').draft).toEqual({})
    expect(read('?amount=&note=tea').draft).toEqual({ note: 'tea' })
  })

  it('trims and caps the note', () => {
    expect(read(`?amount=1&note=${'x'.repeat(300)}`).draft.note).toHaveLength(200)
    expect(read('?amount=1&note=%20%20').draft.note).toBeUndefined()
  })
})

describe('returning after login', () => {
  it('goes back to a quick-add link with its values', () => {
    expect(returnAfterLogin('/quick-add?amount=500&note=lunch')).toBe('/quick-add?amount=500&note=lunch')
    expect(returnAfterLogin('/quick-add')).toBe('/quick-add')
  })

  it('sends anything else to Home', () => {
    expect(returnAfterLogin(undefined)).toBe('/')
    expect(returnAfterLogin('/settings')).toBe('/')
    expect(returnAfterLogin('https://evil.example/quick-add')).toBe('/')
    expect(returnAfterLogin('//evil.example/quick-add')).toBe('/')
    expect(returnAfterLogin('/quick-addition')).toBe('/')
  })
})
