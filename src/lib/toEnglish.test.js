import { describe, it, expect, beforeEach, vi } from 'vitest'
import { englishOps, findJapanese, hasJapanese, toEnglish } from './toEnglish'
import { resetRateGuard, setAiEnabled } from './ai'

let store
beforeEach(() => {
  store = new Map()
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  }
  vi.stubGlobal('navigator', { onLine: true })
  vi.stubEnv('VITE_GEMINI_API_KEY', 'test-key')
  resetRateGuard()
  setAiEnabled('entry', true)
})

const reply = (payload) => {
  const fetch = vi.fn(() =>
    Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }] }),
    })
  )
  vi.stubGlobal('fetch', fetch)
  return fetch
}

const collections = {
  expenses: [
    { id: 'e1', store: 'ローソン', note: 'おにぎり', amount: 300 },
    { id: 'e2', store: 'Lawson', note: '', amount: 200 },
    { id: 'e3', store: 'ﾛｰｿﾝ', amount: 150 },
  ],
  income: [
    {
      id: 'i1',
      note: 'Payslip 2026-03',
      payslip: {
        period: '2026-03',
        payments: [
          { ja: '基本給', en: '', amount: 100 },
          { ja: '特殊勤務手当', en: '', amount: 5 },
          { ja: '謎手当', en: '謎手当', amount: 1 },
        ],
        deductions: [],
      },
    },
  ],
  recurring: [{ id: 'r1', name: '家賃', amount: 60000 }],
}

describe('finding Japanese', () => {
  it('knows Japanese from English', () => {
    expect(hasJapanese('ローソン')).toBe(true)
    expect(hasJapanese('ﾛｰｿﾝ')).toBe(true)
    expect(hasJapanese('Lawson 7-11')).toBe(false)
    expect(hasJapanese(null)).toBe(false)
  })

  it('lists every saved text still in Japanese, and payslip items with no English', () => {
    const found = findJapanese(collections)
    expect(found.map((f) => `${f.name}.${f.field}:${f.text}`)).toEqual([
      'expenses.store:ローソン',
      'expenses.note:おにぎり',
      'expenses.store:ﾛｰｿﾝ',
      'recurring.name:家賃',
      'income.payslip:特殊勤務手当',
      'income.payslip:謎手当',
    ])
  })
})

describe('turning it into English', () => {
  it('sends the words only, and keeps only clean English back', async () => {
    const fetch = reply({ ローソン: 'Lawson', おにぎり: 'Rice ball', 'ﾛｰｿﾝ': 'Lawson', 家賃: 'ローン' })
    const english = await toEnglish(['ローソン', 'おにぎり', 'ﾛｰｿﾝ', '家賃', '基本給', 'Lawson'])
    const sent = JSON.parse(fetch.mock.calls[0][1].body).contents[0].parts[0].text
    // Only the unknown words go out: 基本給 is known here, Lawson is English.
    expect(JSON.parse(sent.slice(sent.lastIndexOf('\n\n') + 2))).toEqual(['ローソン', 'おにぎり', 'ﾛｰｿﾝ', '家賃'])
    expect(english.get('基本給')).toBe('Base pay')
    expect(english.get('ローソン')).toBe('Lawson')
    expect(english.has('家賃')).toBe(false)
    expect(english.has('Lawson')).toBe(false)
  })

  it('writes one update per record, with an undo that puts it all back', () => {
    const found = findJapanese(collections)
    const english = new Map([
      ['ローソン', 'Lawson'],
      ['おにぎり', 'Rice ball'],
      ['特殊勤務手当', 'Special duty allowance'],
    ])
    const { ops, undo, count } = englishOps(found, english, collections)
    expect(count).toBe(2)
    expect(ops[0]).toEqual({ op: 'update', name: 'expenses', id: 'e1', data: { store: 'Lawson', note: 'Rice ball' } })
    expect(undo[0]).toEqual({ op: 'update', name: 'expenses', id: 'e1', data: { store: 'ローソン', note: 'おにぎり' } })
    expect(ops[1].data.payslip.payments[1]).toEqual({ ja: '特殊勤務手当', en: 'Special duty allowance', amount: 5 })
    expect(collections.income[0].payslip.payments[1].en).toBe('')
    expect(undo[1].data.payslip).toBe(collections.income[0].payslip)
  })
})
