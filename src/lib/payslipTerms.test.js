import { describe, it, expect } from 'vitest'
import { englishFor, isTotalLabel, jaFor, lineGroup, lineKey, lineName, TOTALS } from './payslipTerms'

describe('payslip words in English', () => {
  it('knows the lines a payroll-portal slip prints', () => {
    expect(englishFor('遅刻早退控除')).toBe('Late / early-leave deduction')
    expect(englishFor('食券')).toBe('Meal tickets')
    expect(englishFor('社宅使用料')).toBe('Company housing rent')
    expect(englishFor('子ども・子育て支援金')).toBe('Child support levy')
  })

  it('reads a note in brackets after a known word', () => {
    expect(englishFor('通勤手当計(非課税)')).toBe('Commuting allowance (tax-free)')
    expect(englishFor('通勤手当（非課税）')).toBe('Commuting allowance (tax-free)')
    expect(englishFor('謎(非課税)')).toBe('')
  })

  it('treats the bank-transfer line as a total, not a deduction', () => {
    expect(isTotalLabel('振込額')).toBe(true)
    expect(TOTALS['振込額'].key).toBe('bank')
  })

  it('gives a name in English, and Japanese only when nothing else is known', () => {
    expect(lineName({ ja: '所得税', en: '' })).toBe('Income tax')
    expect(lineName({ ja: '謎手当', en: 'Mystery allowance' })).toBe('Mystery allowance')
    expect(lineName({ ja: '謎手当' })).toBe('謎手当')
  })
})

describe('matching lines across months', () => {
  it('sees two printings of one line as the same', () => {
    expect(lineKey('健康保険料')).toBe(lineKey('健康保険'))
    expect(lineKey('所得税 ')).toBe(lineKey('所得税'))
    expect(lineKey('所得税')).not.toBe(lineKey('住民税'))
  })

  it('files an item typed in English under its Japanese term', () => {
    expect(jaFor('Income tax')).toBe('所得税')
    expect(jaFor('  resident TAX ')).toBe('住民税')
    expect(jaFor('Something new')).toBe('')
  })
})

describe('what goes to the government', () => {
  it('sorts deductions into tax, insurance and the rest', () => {
    expect(lineGroup('所得税')).toBe('tax')
    expect(lineGroup('住民税')).toBe('tax')
    expect(lineGroup('年末調整')).toBe('tax')
    expect(lineGroup('健康保険料')).toBe('social')
    expect(lineGroup('厚生年金保険料')).toBe('social')
    expect(lineGroup('雇用保険料')).toBe('social')
    expect(lineGroup('介護保険料')).toBe('social')
    expect(lineGroup('社宅使用料')).toBe('other')
    expect(lineGroup('食券')).toBe('other')
  })

  it('does the same for an item typed in English', () => {
    expect(lineGroup('', 'Income tax')).toBe('tax')
    expect(lineGroup('Resident tax')).toBe('tax')
    expect(lineGroup('', 'Health insurance')).toBe('social')
    expect(lineGroup('', 'Pension')).toBe('social')
    expect(lineGroup('', 'Union dues')).toBe('other')
  })
})
