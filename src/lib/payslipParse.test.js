import { describe, it, expect } from 'vitest'
import { extractPdfItems, groupIntoRows } from './pdfText'
import { parsePayslipRows, checkParsedPayslip, toNumber, findPeriod, readPayslipPdf } from './payslipParse'

// ---- A synthetic payslip PDF ------------------------------------------------
//
// Built here rather than committed as a fixture: a real 給与明細書 carries a
// name, an employee number and a salary, and a test fixture is the easiest way
// in the world to commit one of those by accident. This reproduces the shape of
// a payroll-portal slip — three columns, Shift-JIS text, one letter-spaced label,
// deflate-compressed content stream — with invented figures.

const sjis = (text) => {
  // The handful of kanji these tests use, as cp932 bytes. Written out rather
  // than encoded at runtime because TextEncoder only speaks UTF-8.
  const TABLE = {
    支: [0x8e, 0x78], 給: [0x8b, 0x8b], 控: [0x8d, 0x54], 除: [0x8f, 0x9c],
    そ: [0x82, 0xbb], の: [0x82, 0xcc], 他: [0x91, 0xbc],
    基: [0x8a, 0xee], 本: [0x96, 0x7b],
    所: [0x8f, 0x8a], 得: [0x93, 0xbe], 税: [0x90, 0xc5],
    総: [0x91, 0x8d], 額: [0x8a, 0x7a], 合: [0x8d, 0x87], 計: [0x8c, 0x76],
    差: [0x8d, 0xb7], 引: [0x88, 0xf8],
    通: [0x92, 0xca], 勤: [0x8b, 0xce], 手: [0x8e, 0xe8], 当: [0x93, 0x96],
    出: [0x8f, 0x6f], 日: [0x93, 0xfa], 数: [0x90, 0x94],
    年: [0x94, 0x4e], 月: [0x8c, 0x8e],
  }
  const out = []
  for (const ch of text) {
    if (TABLE[ch]) out.push(...TABLE[ch])
    else out.push(ch.charCodeAt(0) & 0xff)
  }
  return out
}

const esc = (bytes) =>
  bytes
    .map((b) => (b === 0x28 || b === 0x29 || b === 0x5c ? `\\${String.fromCharCode(b)}` : String.fromCharCode(b)))
    .join('')

const show = (x, y, text) => `BT 1 0 0 1 ${x} ${y} Tm (${esc(sjis(text))}) Tj ET\n`

// Each character its own Tm — exactly how the real slip draws a justified label.
const showSpaced = (x, y, text, step = 54) =>
  [...text].map((ch, i) => show(x + i * step, y, ch)).join('')

// Byte-for-byte, NOT TextEncoder: the content stream holds raw Shift-JIS
// bytes, and UTF-8 encoding them turns every 0x8E into two bytes and corrupts
// the whole slip — which is exactly the bug this parser exists to avoid.
const toBytes = (binary) => {
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i) & 0xff
  return out
}

async function buildPdf(content) {
  const raw = toBytes(content)
  const stream = new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))
  const deflated = new Uint8Array(await new Response(stream).arrayBuffer())

  const head =
    '%PDF-1.7\n' +
    '1 0 obj << /Type /Font /Subtype /Type0 /Encoding /90ms-RKSJ-H >> endobj\n' +
    `2 0 obj << /Length ${deflated.length} /Filter /FlateDecode >>\nstream\n`
  const tail = '\nendstream endobj\ntrailer << /Root 1 0 R >>\n%%EOF'

  const bytes = new Uint8Array(head.length + deflated.length + tail.length)
  for (let i = 0; i < head.length; i++) bytes[i] = head.charCodeAt(i)
  bytes.set(deflated, head.length)
  for (let i = 0; i < tail.length; i++) bytes[head.length + deflated.length + i] = tail.charCodeAt(i)
  return bytes.buffer
}

const SLIP =
  show(2000, 3300, '2025') + show(2100, 3300, '年') + show(2150, 3300, '10') + show(2200, 3300, '月') +
  // section headers
  show(608, 3197, '支給') + show(1553, 3197, '控除') + show(2467, 3197, 'その他') +
  // rows: label at 265 / 1201 / 2149, amount at 788 / 1733 / 2677
  showSpaced(265, 3038, '基本給') + show(788, 3038, '250,000') +
  show(1201, 3038, '所得税') + show(1733, 3038, '12,000') +
  show(2149, 3038, '出勤日数') + show(2677, 3038, '20') +
  show(265, 2958, '通勤手当') + show(788, 2958, '5,600') +
  show(1201, 2958, 'その他控除1') + show(1733, 2958, '3,000') +
  // totals
  show(265, 792, '総支給額') + show(788, 792, '255,600') +
  show(1201, 792, '控除合計') + show(1733, 792, '15,000') +
  show(2149, 792, '差引支給額') + show(2677, 792, '240,600')

describe('toNumber', () => {
  it('reads yen figures however they are printed', () => {
    expect(toNumber('300,000')).toBe(300000)
    expect(toNumber('０')).toBe(0)
    expect(toNumber('0.00')).toBe(0)
    expect(toNumber('¥1,234')).toBe(1234)
    expect(toNumber('150,000円')).toBe(150000)
  })
  it('refuses anything that is not a number, rather than guessing', () => {
    expect(toNumber('基本給')).toBe(null)
    expect(toNumber('')).toBe(null)
    expect(toNumber('その他控除1名')).toBe(null)
    expect(toNumber(undefined)).toBe(null)
  })
})

describe('findPeriod', () => {
  it('reads 2025年10月 even when drawn one character at a time', () => {
    expect(findPeriod([{ cells: [{ text: '2' }, { text: '0' }, { text: '2' }, { text: '5' }, { text: '年' }, { text: '1' }, { text: '0' }, { text: '月' }] }])).toBe('2025-10')
  })
  it('pads a single-digit month', () => {
    expect(findPeriod([{ cells: [{ text: '2026年4月' }] }])).toBe('2026-04')
  })
  it('is empty rather than wrong when there is no date', () => {
    expect(findPeriod([{ cells: [{ text: 'hello' }] }])).toBe('')
  })
})

describe('reading a payslip PDF end to end', () => {
  it('extracts positioned text through inflate + Shift-JIS', async () => {
    const items = await extractPdfItems(await buildPdf(SLIP))
    expect(items.length).toBeGreaterThan(0)
    expect(items.some((i) => i.text === '支給')).toBe(true)
    expect(items.some((i) => i.text === '250,000')).toBe(true)
  })

  it('reassembles a label the PDF drew character by character', async () => {
    const rows = groupIntoRows(await extractPdfItems(await buildPdf(SLIP)))
    const slip = parsePayslipRows(rows)
    expect(slip.payments.find((p) => p.ja === '基本給')).toBeTruthy()
  })

  it('splits payments, deductions and attendance by column', async () => {
    const slip = parsePayslipRows(groupIntoRows(await extractPdfItems(await buildPdf(SLIP))))
    expect(slip.period).toBe('2025-10')
    expect(slip.payments.map((p) => [p.ja, p.amount])).toEqual([
      ['基本給', 250000],
      ['通勤手当', 5600],
    ])
    expect(slip.deductions.map((d) => [d.ja, d.amount])).toEqual([
      ['所得税', 12000],
      ['その他控除1', 3000],
    ])
    expect(slip.attendance.map((a) => [a.ja, a.amount])).toEqual([['出勤日数', 20]])
  })

  it('attaches English to every line it knows', async () => {
    const slip = parsePayslipRows(groupIntoRows(await extractPdfItems(await buildPdf(SLIP))))
    expect(slip.payments.find((p) => p.ja === '通勤手当').en).toBe('Commuting allowance')
    expect(slip.deductions.find((d) => d.ja === 'その他控除1').en).toBe('Other deduction 1')
  })

  it('keeps totals apart from line items, so nothing is counted twice', async () => {
    const slip = parsePayslipRows(groupIntoRows(await extractPdfItems(await buildPdf(SLIP))))
    expect(slip.totals.gross).toBe(255600)
    expect(slip.totals.deductions).toBe(15000)
    expect(slip.totals.net).toBe(240600)
    expect(slip.payments.some((p) => p.ja === '総支給額')).toBe(false)
  })

  it("confirms the slip's own arithmetic", async () => {
    const slip = parsePayslipRows(groupIntoRows(await extractPdfItems(await buildPdf(SLIP))))
    expect(checkParsedPayslip(slip)).toEqual({ ok: true, problems: [] })
  })

  it('reports a mismatch instead of saving a misread', () => {
    const bad = {
      period: '2025-10',
      payments: [{ ja: '基本給', amount: 250000 }],
      deductions: [{ ja: '所得税', amount: 12000 }],
      totals: { gross: 999999, deductions: 12000, net: 240600 },
    }
    const result = checkParsedPayslip(bad)
    expect(result.ok).toBe(false)
    expect(result.problems.join(' ')).toMatch(/gross pay reads/)
  })
})

describe('readPayslipPdf', () => {
  it('says a scan needs the AI reader rather than returning nothing', async () => {
    const empty = await buildPdf('% no text operators here\n')
    const file = { arrayBuffer: async () => empty }
    const out = await readPayslipPdf(file)
    expect(out.ok).toBe(false)
    expect(out.scanned).toBe(true)
  })

  it('reports a layout it cannot read rather than half-reading it', async () => {
    const odd = await buildPdf(show(100, 100, 'hello') + show(200, 100, 'world'))
    const out = await readPayslipPdf({ arrayBuffer: async () => odd })
    expect(out.ok).toBe(false)
    expect(out.reason).toMatch(/pay and deduction columns/)
  })
})
