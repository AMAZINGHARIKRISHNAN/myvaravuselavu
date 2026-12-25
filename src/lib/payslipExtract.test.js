import { describe, it, expect, beforeEach, vi } from 'vitest'
import { PAYSLIP_PROMPT, aiSlip, extractPayslip } from './payslipExtract'
import { setAiEnabled, resetRateGuard } from './ai'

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
  setAiEnabled('payslips', true)
})

const reply = (payload) =>
  vi.stubGlobal('fetch', () =>
    Promise.resolve({
      ok: true,
      status: 200,
      json: () =>
        Promise.resolve({
          candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }],
        }),
    })
  )

// The shape of a real payroll-portal slip (三列: 支給 / 控除 / その他), with
// invented figures. A late/early deduction prints as a minus pay line.
const consistent = {
  kind: 'salary',
  period: '2026-03',
  payments: [
    { ja: '基本給(月給者)', en: 'Base salary', amount: 250000 },
    { ja: '遅刻早退控除', en: 'Late deduction', amount: -500 },
    { ja: '食事補助費', en: 'Meal subsidy', amount: 8000 },
    { ja: '通勤手当計(非課税)', en: 'Commuting allowance (non-taxable)', amount: 12000 },
  ],
  deductions: [
    { ja: '健康保険料', en: 'Health insurance', amount: 12000 },
    { ja: '厚生年金保険料', en: 'Pension', amount: 22000 },
    { ja: '雇用保険料', en: 'Employment insurance', amount: 1500 },
    { ja: '所得税', en: 'Income tax', amount: 5000 },
    { ja: '社宅使用料', en: 'Company housing', amount: 30000 },
  ],
  attendance: [
    { ja: '出勤日数', en: 'Days worked', amount: 20 },
    { ja: '欠勤日数', en: 'Days absent', amount: 0 },
  ],
  totals: { gross: 269500, deductions: 70500, net: 199000 },
  confidence: 0.95,
}

describe('the prompt', () => {
  it('asks for every printed line with its Japanese label and an English meaning', () => {
    expect(PAYSLIP_PROMPT).toMatch(/EVERY line/)
    expect(PAYSLIP_PROMPT).toContain('"ja"')
    expect(PAYSLIP_PROMPT).toContain('"en"')
    expect(PAYSLIP_PROMPT).toContain('総支給額')
    expect(PAYSLIP_PROMPT).toContain('差引支給額')
    expect(PAYSLIP_PROMPT).toContain('賞与')
    expect(PAYSLIP_PROMPT).toMatch(/令和/)
  })

  // If the model "helpfully" fixes a line, the sum check can no longer tell
  // us the read was wrong.
  it('forbids the model correcting the figures', () => {
    expect(PAYSLIP_PROMPT).toMatch(/Do not calculate, correct or guess/i)
    expect(PAYSLIP_PROMPT).toMatch(/Never put a total in a list/)
  })
})

describe('a reading becomes a slip', () => {
  it('keeps every line, in English, and checks the sums', () => {
    const { ok, problems, slip } = aiSlip(consistent)
    expect(problems).toEqual([])
    expect(ok).toBe(true)
    expect(slip.payments).toHaveLength(4)
    expect(slip.payments[1]).toEqual({ ja: '遅刻早退控除', en: 'Late / early-leave deduction', amount: -500 })
    expect(slip.payments[3].en).toBe('Commuting allowance (tax-free)')
    expect(slip.deductions.map((l) => l.en)).toEqual([
      'Health insurance', 'Pension (employees)', 'Employment insurance', 'Income tax', 'Company housing rent',
    ])
    expect(slip.attendance).toHaveLength(2)
  })

  it('uses the model’s English for a word this app does not know', () => {
    const { slip } = aiSlip({ ...consistent, payments: [{ ja: '特殊勤務手当', en: 'Special duty allowance', amount: 269500 }] })
    expect(slip.payments[0].en).toBe('Special duty allowance')
  })

  it('moves a total the model listed as a line into the totals', () => {
    const { slip, ok } = aiSlip({
      ...consistent,
      deductions: [...consistent.deductions, { ja: '社会保険料合計', amount: 35500 }],
      totals: { gross: 269500, net: 199000, deductions: 70500 },
    })
    expect(ok).toBe(true)
    expect(slip.deductions).toHaveLength(5)
    expect(slip.totals.socialInsurance).toBe(35500)
  })

  it('files a line under the label saved slips already use', () => {
    const { slip } = aiSlip({ ...consistent, deductions: [{ ja: '健康保険', amount: 70500 }] }, ['健康保険料'])
    expect(slip.deductions[0].ja).toBe('健康保険料')
  })

  it('reads a bonus slip, an era year and printed number strings', () => {
    const { slip } = aiSlip({
      kind: 'salary',
      period: '令和8年6月',
      payments: [{ ja: '賞与', amount: '¥400,000' }],
      deductions: [{ ja: '所得税', amount: '20,000円' }],
      totals: { gross: '400,000', net: '380,000' },
    })
    expect(slip).toMatchObject({ kind: 'bonus', period: '2026-06' })
    expect(slip.payments[0]).toMatchObject({ en: 'Bonus', amount: 400000 })
    expect(slip.deductions[0].amount).toBe(20000)
  })

  // The whole point of the guard: a misread must surface, not save.
  it('flags a slip whose numbers contradict each other', () => {
    const { ok, problems } = aiSlip({ ...consistent, totals: { ...consistent.totals, net: 300000 } })
    expect(ok).toBe(false)
    expect(problems.join(' ')).toMatch(/take-home reads/)
  })

  it('says so when nothing was readable', () => {
    expect(aiSlip({ confidence: 0 })).toMatchObject({ ok: false, problems: ['No payslip lines could be read.'] })
  })
})

describe('extractPayslip', () => {
  it('sends the picture with the lite model and returns the checked slip', async () => {
    reply(consistent)
    const { slip, ok } = await extractPayslip('data:image/jpeg;base64,AAA')
    expect(ok).toBe(true)
    expect(slip.totals.net).toBe(199000)
  })

  it('refuses when the payslip feature is off', async () => {
    setAiEnabled('payslips', false)
    reply(consistent)
    await expect(extractPayslip('data:image/jpeg;base64,AAA')).rejects.toThrow(/feature off/)
  })

  it('lets an offline failure through so the caller can fall back to typing', async () => {
    vi.stubGlobal('navigator', { onLine: false })
    await expect(extractPayslip('data:image/jpeg;base64,AAA')).rejects.toThrow(/offline/)
  })
})
