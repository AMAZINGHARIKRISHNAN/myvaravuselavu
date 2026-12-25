import { describe, expect, it } from 'vitest'
import { sjisBytes } from '../../test/sjis'
import { BankFileError, cleanText, csvCells, decodeBankFile, parseBankCsv, readBankFile, typeKey } from './bankCsv'
import { addsUp, appEntries, balancePreview, decisionFor, displayName, planBankImport, rowKind, totalsAdded } from './bankPlan'
import { SAMPLE, bankCsv } from './bankFixture'

// Every row, shop, name and amount in this file is made up.

const utf8 = (text) => new TextEncoder().encode(text)
const MUFJ = { id: 'a1', label: 'MUFJ', country: 'JP', openingBalance: 0, openingBalanceAt: new Date(2026, 5, 30) }
const ACCOUNTS = [MUFJ, { id: 'a2', label: 'PayPay', country: 'JP', openingBalance: 0 }]
const at = (day, hour = 12) => new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)), hour)
const expense = (id, day, amount, store, more = {}) => ({ id, date: at(day), amount, store, category: 'Food', paymentMethod: 'MUFJ', country: 'JP', note: '', ...more })
const read = (rows, opts) => readBankFile(utf8(bankCsv(rows, opts)), 'MUFJ')
const plan = async (rows, data = {}, more = {}) => planBankImport({ rows: (await read(rows)).rows, account: MUFJ, data, accounts: ACCOUNTS, ...more })
const group = (p, g) => p.items.filter((i) => i.group === g)

describe('reading the file', () => {
  it('reads Shift-JIS and UTF-8 files the same (test 1)', async () => {
    const text = bankCsv(SAMPLE)
    const a = await readBankFile(sjisBytes(text), 'MUFJ')
    const b = await readBankFile(utf8(text), 'MUFJ')
    const c = await readBankFile(Uint8Array.of(0xef, 0xbb, 0xbf, ...utf8(text)), 'MUFJ')
    expect(a.encoding).toBe('Shift-JIS')
    expect(b.encoding).toBe('UTF-8')
    expect(a.rows).toEqual(b.rows)
    expect(c.rows).toEqual(b.rows)
    expect(a.rows).toHaveLength(SAMPLE.length)
    expect(a.rows[2]).toMatchObject({ date: '2026-07-03', type: 'デビット1', ref: '111111', name: 'ホシゾラマート', out: 1200, in: 0, signed: -1200 })
    // The original bank text is kept exactly.
    expect(a.rows[2].descRaw).toBe('１１１１１１　ﾎｼｿﾞﾗﾏｰﾄ')
  })

  it('refuses bytes that are neither encoding', () => {
    expect(() => decodeBankFile(Uint8Array.of(0x82, 0xff, 0xfe, 0x80))).toThrow(BankFileError)
  })

  it('keeps quoted amounts whole and reads dates as plain days', () => {
    expect(csvCells('a,"1,000",""\r\n"x""y",2,3\n')).toEqual([['a', '1,000', ''], ['x"y', '2', '3']])
    const [row] = parseBankCsv('2026/1/5,カ－ド,,"1,000",,"9,000",,,\n')
    expect(row).toMatchObject({ date: '2026-01-05', out: 1000, in: 0, balance: 9000 })
  })

  it('turns full-width text and the bank’s odd dashes into normal text', () => {
    expect(cleanText('ＡＢＣ　１２３')).toBe('ABC 123')
    expect(typeKey('カ－ド')).toBe('カード')
    expect(typeKey('カードＣ１')).toBe('カードC1')
    expect(typeKey('振込ＩＢ２')).toBe('振込IB2')
  })

  it('reads a newest-first file too', async () => {
    const lines = bankCsv(SAMPLE, { header: false }).trim().split('\r\n').reverse().join('\r\n')
    const back = await readBankFile(utf8(lines), 'MUFJ')
    expect(back.rows.map((r) => r.fp)).toEqual((await read(SAMPLE)).rows.map((r) => r.fp))
  })

  it('stops on a row whose balance does not add up, with nothing to import (test 12)', () => {
    const broken = bankCsv(SAMPLE).replace('"127,600"', '"127,700"')
    expect(broken).not.toBe(bankCsv(SAMPLE))
    let error
    try {
      parseBankCsv(broken)
    } catch (e) {
      error = e
    }
    expect(error).toBeInstanceOf(BankFileError)
    expect(error.rowNumber).toBe(6)
    expect(error.message).toMatch(/row 6 does not add up.*nothing was imported/i)
  })

  it('refuses a broken date or amount instead of guessing', () => {
    expect(() => parseBankCsv('2026/13/5,カ－ド,,100,,900,,,\n')).toThrow(/not a date/)
    expect(() => parseBankCsv('2026/1/5,カ－ド,,abc,,900,,,\n')).toThrow(/not an amount/)
  })
})

describe('fingerprints', () => {
  it('keeps two identical purchases on the same day apart (test 4)', async () => {
    const same = [
      ['2026/7/3', 'デビット１', '１１１１１１　ﾎｼｿﾞﾗﾏｰﾄ', 500, 0],
      ['2026/7/3', 'デビット１', '１１１１１１　ﾎｼｿﾞﾗﾏｰﾄ', 500, 0],
    ]
    const { rows } = await read(same, { start: 5000 })
    expect(rows[0].fp).not.toBe(rows[1].fp)
    const p = await plan(same)
    expect(group(p, 'new')).toHaveLength(2)
  })

  it('adds nothing the second time the same file is read (test 2)', async () => {
    const first = await read(SAMPLE)
    const imported = new Set(first.rows.map((r) => r.fp))
    const again = await plan(SAMPLE, {}, { imported })
    expect(again.summary).toMatchObject({ imported: SAMPLE.length - 1, new: 0, ask: 0, sure: 0 })
    expect(again.items.filter((i) => decisionFor(i)?.action === 'add')).toHaveLength(0)
  })

  it('adds only the new rows of an overlapping file (test 3)', async () => {
    const early = SAMPLE.slice(0, 8)
    const imported = new Set((await read(early)).rows.map((r) => r.fp))
    const p = await plan(SAMPLE, {}, { imported })
    expect(p.summary.imported).toBe(7)
    const rest = p.items.filter((i) => ['new', 'ask', 'sure'].includes(i.group))
    expect(rest.map((i) => i.row.seq)).toEqual(SAMPLE.slice(8).map((_, n) => n + 8))
  })

  it('depends on the account', async () => {
    const a = await readBankFile(utf8(bankCsv(SAMPLE)), 'MUFJ')
    const b = await readBankFile(utf8(bankCsv(SAMPLE)), 'Other')
    expect(a.rows[2].fp).not.toBe(b.rows[2].fp)
  })
})

describe('what each row type is', () => {
  it('knows the bank’s row types and asks about the rest', async () => {
    const { rows } = await read(SAMPLE)
    expect(rows.map((r) => rowKind(r).kind)).toEqual([
      'opening', 'atmIn', 'purchase', 'purchase', 'atmOut', 'paypay', 'wise', 'pasmo', 'purchase', 'refund',
      'bill', 'salary', 'person', 'fee', 'cashback', 'interest', 'unknown',
    ])
  })

  it('asks about カードC1 and about any transfer coming in', async () => {
    const { rows } = await read([
      ['2026/7/2', 'カードＣ１', '', 0, 9000],
      ['2026/7/3', 'カードＣ１', '', 3000, 0],
      ['2026/7/4', '振込２', 'ｶ)ｻﾝﾌﾟﾙｼｮｳｼﾞ', 0, 4000],
      ['2026/7/5', '振込ＩＢ２', 'WISE PAYMENTS', 1000, 0],
    ])
    expect(rowKind(rows[0])).toEqual({ kind: 'unknown', ask: 'unknown' })
    expect(rowKind(rows[1])).toEqual({ kind: 'atmOut', ask: 'cardC1' })
    expect(rowKind(rows[2])).toEqual({ kind: 'transferIn', ask: 'transferIn' })
    expect(rowKind(rows[3])).toEqual({ kind: 'wise' })
  })

  it('makes no entry for the row that opens the account', async () => {
    const p = await plan(SAMPLE)
    expect(p.items[0].group).toBe('none')
    expect(decisionFor(p.items[0])).toBeNull()
  })

  it('does not count ATM, PayPay, PASMO or Wise rows as spending (test 8)', async () => {
    const p = await plan(SAMPLE)
    const moves = p.items.filter((i) => ['atmOut', 'atmIn', 'paypay', 'pasmo', 'wise'].includes(i.kind))
    expect(moves).toHaveLength(5)
    expect(moves.every((i) => decisionFor(i)?.action === 'add')).toBe(true)
    // Spending: two ¥1,200 purchases, ¥4,800 less its ¥800 refund, the ¥3,900 bill and the ¥330 fee.
    expect(totalsAdded(p)).toEqual({ spending: 1200 + 1200 + 4800 - 800 + 3900 + 330, income: 12 + 3 })
  })

  it('never says who a Wise payment was for', async () => {
    const p = await plan(SAMPLE)
    const wise = p.items.find((i) => i.kind === 'wise')
    expect(wise.group).toBe('new')
    expect(JSON.stringify(wise)).not.toMatch(/taxPersonId/)
  })
})

describe('matching with logged entries', () => {
  const shop = [['2026/7/3', 'デビット１', '１１１１１１　ﾎｼｿﾞﾗﾏｰﾄ', 1200, 0]]
  const aliases = { ホシゾラマート: 'Hoshizora Mart' }

  it('preselects Merge only when amount, date, name and uniqueness all hold', async () => {
    const data = { expenses: [expense('e1', '2026-07-02', 1200, 'Hoshizora Mart')] }
    const p = await plan(shop, data, { aliases })
    expect(p.items[0]).toMatchObject({ group: 'sure', result: 'sure', choice: 'merge', name: 'Hoshizora Mart', aliased: true })
    expect(p.items[0].match.key).toBe('e-e1')
    expect(p.onlyInApp).toHaveLength(0)
  })

  it('asks when the name is unclear, and always shows the original text', async () => {
    const data = { expenses: [expense('e1', '2026-07-02', 1200, 'Hoshizora Mart')] }
    const p = await plan(shop, data)
    expect(p.items[0]).toMatchObject({ group: 'ask', result: 'possible', why: 'name', choice: null })
    expect(displayName(p.items[0].row)).toEqual({ name: 'ホシゾラマート', aliased: false })
    expect(p.items[0].row.descRaw).toBe('１１１１１１　ﾎｼｿﾞﾗﾏｰﾄ')
  })

  it('asks when the date is 4 to 7 days away, and ignores anything further', async () => {
    const near = await plan(shop, { expenses: [expense('e1', '2026-07-08', 1200, 'Hoshizora Mart')] }, { aliases })
    expect(near.items[0]).toMatchObject({ group: 'ask', result: 'possible', why: 'date' })
    const far = await plan(shop, { expenses: [expense('e1', '2026-07-11', 1200, 'Hoshizora Mart')] }, { aliases })
    expect(far.items[0].group).toBe('new')
  })

  it('always asks when there are two possible matches (test 5)', async () => {
    const data = { expenses: [expense('e1', '2026-07-03', 1200, 'Hoshizora Mart'), expense('e2', '2026-07-03', 1200, 'Hoshizora Mart')] }
    const one = await plan(shop, data, { aliases })
    expect(one.items[0]).toMatchObject({ group: 'ask', result: 'possible', why: 'several', choice: null })
    expect(one.items[0].candidates).toHaveLength(2)

    // Two bank rows, one entry: neither may take it by itself.
    const two = await plan(SAMPLE.slice(2, 4), { expenses: [expense('e1', '2026-07-03', 1200, 'Hoshizora Mart')] }, { aliases })
    expect(two.items.map((i) => i.group)).toEqual(['ask', 'ask'])
    expect(two.items.every((i) => i.why === 'shared' && decisionFor(i) === null)).toBe(true)
  })

  it('never merges a different amount by itself (test 6)', async () => {
    const data = { expenses: [expense('e1', '2026-07-03', 1250, 'Hoshizora Mart')] }
    const p = await plan(shop, data, { aliases })
    expect(p.items[0]).toMatchObject({ group: 'ask', result: 'amountDiffers', choice: null, match: null })
    expect(decisionFor(p.items[0])).toBeNull()
  })

  it('only compares the same direction and the same account, or no account', async () => {
    const data = {
      expenses: [expense('e1', '2026-07-03', 1200, 'Hoshizora Mart', { paymentMethod: 'PayPay' }), expense('e2', '2026-07-03', 1200, 'Hoshizora Mart', { paymentMethod: null })],
      income: [{ id: 'i1', date: at('2026-07-03'), amount: 1200, source: 'Hoshizora Mart', account: 'MUFJ' }],
    }
    const p = await plan(shop, data, { aliases })
    expect(p.items[0].candidates.map((e) => e.key)).toEqual(['e-e2'])
    expect(p.items[0].candidates[0].noAccount).toBe(true)
  })

  it('lets several entries stand for one row only when they add up, by hand', async () => {
    const data = { expenses: [expense('e1', '2026-07-03', 700, 'Hoshizora Mart'), expense('e2', '2026-07-03', 500, 'Hoshizora Mart')] }
    const p = await plan(shop, data, { aliases })
    const entries = appEntries(MUFJ, data, ACCOUNTS)
    expect(decisionFor(p.items[0])).toBeNull()
    expect(addsUp(p.items[0], entries)).toBe(true)
    expect(addsUp(p.items[0], entries.slice(0, 1))).toBe(false)
  })

  it('lists an entry that is only in the app, and never removes it (test 11)', async () => {
    const data = { expenses: [expense('e9', '2026-07-14', 640, 'Kumo Cafe')] }
    const before = structuredClone(data)
    const p = await plan(SAMPLE, data)
    expect(p.onlyInApp.map((e) => e.key)).toEqual(['e-e9'])
    expect(data).toEqual(before)
    expect(JSON.stringify(p.items.map((i) => decisionFor(i)))).not.toMatch(/delete|remove/)
  })

  it('does not call an entry "only in the app" once it is joined to a row of the file', async () => {
    const { rows } = await read(SAMPLE)
    const row = rows.find((r) => r.out > 0)
    const data = { expenses: [{ ...expense('e9', row.date, row.out, 'Kumo Cafe'), bank: { fp: row.fp } }] }
    const p = await plan(SAMPLE, data, { imported: new Set([row.fp]) })
    expect(p.onlyInApp).toHaveLength(0)
    expect(p.items.find((i) => i.id === row.fp).group).toBe('imported')
    expect(p.items.some((i) => i.candidates.some((e) => e.key === 'e-e9'))).toBe(false)
  })

  it('joins salary to its payslip instead of adding a second income (test 9)', async () => {
    const data = { income: [{ id: 'i1', date: at('2026-07-24'), amount: 250000, net: 250000, source: 'Salary', account: 'MUFJ', payslip: { period: '2026-07', kind: 'salary' } }] }
    const p = await plan(SAMPLE, data)
    const salary = p.items.find((i) => i.kind === 'salary')
    expect(salary).toMatchObject({ group: 'sure', choice: 'merge' })
    expect(salary.match.key).toBe('i-i1')
    expect(totalsAdded(p).income).toBe(15)
  })

  it('asks to link by hand when no payslip has that take-home pay', async () => {
    const p = await plan(SAMPLE)
    expect(p.items.find((i) => i.kind === 'salary')).toMatchObject({ group: 'ask', choice: null })
    expect(p.items.find((i) => i.kind === 'salary').question.options).toContain('Link to a payslip')
  })

  it('links a refund to its purchase by reference, lowering spending (test 10)', async () => {
    const p = await plan(SAMPLE)
    const refund = p.items.find((i) => i.kind === 'refund')
    expect(refund.group).toBe('new')
    expect(refund.refunds.item.row.ref).toBe('333333')
    expect(refund.refunds.amount).toBe(4800)
  })

  it('asks about a refund with no matching purchase, or refunds bigger than the purchase', async () => {
    const lone = await plan([['2026/7/15', 'デビット３', '９９９９９９　ﾂｷﾉｼｮﾃﾝ', 0, 800]])
    expect(lone.items[0]).toMatchObject({ group: 'ask', choice: null })
    const over = await plan([
      ['2026/7/12', 'デビット１', '３３３３３３　ﾂｷﾉｼｮﾃﾝ', 1000, 0],
      ['2026/7/15', 'デビット３', '３３３３３３　ﾂｷﾉｼｮﾃﾝ', 0, 600],
      ['2026/7/16', 'デビット３', '３３３３３３　ﾂｷﾉｼｮﾃﾝ', 0, 600],
    ])
    expect(over.items.map((i) => i.group)).toEqual(['new', 'new', 'ask'])
  })

  it('sets rows before the starting balance apart, set to Skip', async () => {
    const late = { ...MUFJ, openingBalance: 128800, openingBalanceAt: new Date(2026, 6, 5) }
    const { rows } = await read(SAMPLE)
    const p = planBankImport({ rows, account: late, data: {}, accounts: [late] })
    expect(p.summary.before).toBe(3)
    expect(group(p, 'before').every((i) => decisionFor(i).action === 'skip')).toBe(true)
  })
})

describe('the balance check', () => {
  it('matches the bank when every row is decided, and adds no adjustment', async () => {
    const p = await plan(SAMPLE)
    const choices = Object.fromEntries(group(p, 'ask').map((i) => [i.id, { action: 'add' }]))
    const check = balancePreview(p, { data: {}, accounts: ACCOUNTS, choices })
    expect(check).toMatchObject({ matches: true, difference: 0, causes: [] })
    expect(check.after).toBe(p.finalBalance)
  })

  it('shows the exact difference and why, when rows are waiting or skipped', async () => {
    const p = await plan(SAMPLE)
    const check = balancePreview(p, { data: {}, accounts: ACCOUNTS })
    const waiting = group(p, 'ask').reduce((s, i) => s + i.row.signed, 0)
    expect(check.matches).toBe(false)
    expect(check.difference).toBe(waiting)
    expect(check.causes.join(' ')).toMatch(/3 rows still need your answer/)
  })

  it('does not count a merged entry twice', async () => {
    const data = { expenses: [expense('e1', '2026-07-03', 1200, 'Hoshizora Mart')] }
    const p = await plan(SAMPLE.slice(0, 3), data, { aliases: { ホシゾラマート: 'Hoshizora Mart' } })
    expect(p.items[2].group).toBe('sure')
    expect(balancePreview(p, { data, accounts: ACCOUNTS })).toMatchObject({ matches: true, appNow: -1200 })
  })

  it('shows an Unexplained record with the rows that may explain it, and counts it until you fix it', async () => {
    const rows = SAMPLE.slice(0, 3)
    // Reconcile booked ¥1,200 of missing money as spending. The bank file now has that purchase.
    const data = { expenses: [expense('u1', '2026-07-03', 1200, '', { category: 'Other', note: '❓ Unexplained (reconcile)' })] }
    const p = await plan(rows, data)
    expect(p.items[2].group).toBe('new')
    expect(p.onlyInApp).toHaveLength(0)
    expect(p.unexplained).toHaveLength(1)
    expect(p.unexplained[0].exact.map((i) => i.row.ref)).toEqual(['111111'])

    const left = balancePreview(p, { data, accounts: ACCOUNTS })
    expect(left.difference).toBe(1200)
    expect(left.causes.join(' ')).toMatch(/unexplained/i)
    const fixed = balancePreview(p, { data, accounts: ACCOUNTS, fixes: { 'e-u1': { action: 'remove' } } })
    expect(fixed.matches).toBe(true)
    const half = balancePreview(p, { data, accounts: ACCOUNTS, fixes: { 'e-u1': { action: 'reduce', by: 500 } } })
    expect(half.difference).toBe(700)
  })
})
