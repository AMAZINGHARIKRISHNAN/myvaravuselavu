import { describe, expect, it } from 'vitest'
import { claimStatus, sentYear } from './family'
import { rulesFor } from './rules'
import { packFileIds, safeFileName, yearPackEntries } from './yearPack'
import { zipBytes } from './zip'

// Every person, number and amount here is made up.
const YEAR = 2026
const rules = rulesFor(YEAR)
const TODAY = new Date('2026-12-20T03:00:00Z')

const ACCOUNT = '000987654321'
const ACCOUNT_2 = '4455-6677-8899'
const IFSC = 'SAMP0001234'
const HOLDER = 'Test Holder Senior'
const BIRTH = '1968-05-10'
const BIRTH_2 = '1999-02-03'

const sent = (id, day, amount, extra = {}) => ({
  id,
  date: new Date(`${day}T12:00:00+09:00`),
  amountSent: amount,
  fee: 0,
  fromCountry: 'JP',
  toCountry: 'IN',
  method: 'Wise',
  ...extra,
})

const checks = { myName: true, receiverName: true, date: true, amount: true }

const father = {
  id: 'p1',
  nickname: 'Appa',
  relation: 'father',
  livesAbroad: true,
  exception: 'none',
  incomeUnderLimit: { 2026: true },
  docs: { relationship: 'f-rel', translation: 'not-needed' },
  birth: BIRTH,
  bankName: 'Sample Bank',
  bankLast4: '4321',
  bank: { holder: HOLDER, bank: 'Sample Bank', branch: 'Sample Branch', ifsc: IFSC, number: ACCOUNT, type: 'Savings', notes: 'Main account' },
}
const sister = {
  id: 'p2',
  nickname: '<b>Thangachi</b> & "co"',
  relation: 'sister',
  livesAbroad: true,
  exception: 'none',
  incomeUnderLimit: {},
  docs: {},
  birth: BIRTH_2,
  bank: { holder: 'Another Holder', bank: 'Other Bank', ifsc: 'OTHR0009999', number: ACCOUNT_2 },
}

const transfers = [
  sent('t1', '2026-03-10', 200000, { taxPersonId: 'p1', route: 'direct', receiptFileId: 'f-r1', translationFileId: 'f-r1t', receiptChecks: checks }),
  sent('t2', '2026-06-10', 190000, { taxPersonId: 'p1', route: 'direct', receiptFileId: 'f-r2', receiptChecks: checks, method: `Bank to ${ACCOUNT} ${IFSC}` }),
  // Cash never counts, so its receipt stays out of the pack.
  sent('t3', '2026-07-01', 50000, { taxPersonId: 'p1', route: 'cash', receiptFileId: 'f-cash' }),
  sent('t4', '2026-08-01', 30000, { taxPersonId: 'p2', route: 'direct', method: `${HOLDER} 4455 6677 8899` }),
  sent('t5', '2025-12-30', 99000, { taxPersonId: 'p1', route: 'direct', receiptFileId: 'f-old' }),
]

const cardsFor = (people) =>
  people.map((p) => ({
    person: p,
    status: claimStatus(p, transfers, YEAR, rules, { today: TODAY }),
    yearTransfers: transfers.filter((t) => t.taxPersonId === p.id && sentYear(t) === YEAR),
    plans: [],
  }))

const pdf = (label) => new TextEncoder().encode(`%PDF-1.4 made-up ${label}`)
const files = ['f-rel', 'f-r1', 'f-r1t', 'f-r2', 'f-cash', 'f-old'].map((id) => ({ id, kind: 'receipt', chunks: 1 }))
const fileBytes = {
  'f-rel': { bytes: pdf('relationship'), mime: 'application/pdf', name: `scan ${ACCOUNT}.pdf` },
  'f-r1': { bytes: new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]), mime: 'image/jpeg', name: 'receipt.jpg' },
  'f-r1t': { bytes: pdf('translation'), mime: '', name: 'translation' },
  'f-r2': { bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9]), mime: 'image/png', name: 'r2.png' },
  'f-cash': { bytes: pdf('cash'), mime: 'application/pdf', name: 'cash.pdf' },
  'f-old': { bytes: pdf('old'), mime: 'application/pdf', name: 'old.pdf' },
}

const build = (people = [father, sister]) => yearPackEntries({ year: YEAR, cards: cardsFor(people), files, fileBytes, madeOn: '2026-12-20' })
const htmlOf = (entries) => new TextDecoder().decode(entries[0].bytes)

describe('year-end pack', () => {
  it('lists the documents to decrypt: own documents and receipts of counted transfers only', () => {
    expect(packFileIds({ year: YEAR, cards: cardsFor([father, sister]) }).sort()).toEqual(['f-r1', 'f-r1t', 'f-r2', 'f-rel'])
  })

  it('puts a summary first, then each document in its person folder', () => {
    const entries = build()
    expect(entries.map((e) => e.name)).toEqual(['summary.html', 'Appa/relationship-1.pdf', 'Appa/receipt-1.jpg', 'Appa/receipt-translation-1.pdf', 'Appa/receipt-2.png'])
    expect([...entries[2].bytes]).toEqual([0xff, 0xd8, 0xff, 1, 2, 3])
    // The archive builds from them as they are.
    expect(zipBytes(entries).length).toBeGreaterThan(entries.reduce((s, e) => s + e.bytes.length, 0))
  })

  it('shows age, rule, counted amount, transfers, status and documents for each person', () => {
    const html = htmlOf(build())
    expect(html).toContain('<h2>Appa</h2>')
    expect(html).toContain('<td>58</td>')
    expect(html).toContain('at least ¥380,000 must reach them from Japan in 2026')
    expect(html).toContain('¥390,000')
    expect(html).toContain('<td>2026-03-10</td><td class="num">¥200,000</td><td>Wise</td><td>Direct from Japan')
    expect(html).toContain('✓ Ready to claim')
    expect(html).toContain('Relationship proof: <a href="Appa/relationship-1.pdf">')
    expect(html).toContain('Japanese translation: Not needed')
    expect(html).not.toContain('2026-07-01')
    expect(html).not.toContain('2025-12-30')
    // The sister: 27, proof only, things still missing.
    expect(html).toContain('! Needs action')
    expect(html).toContain('<li>Attach the relationship proof</li>')
    expect(html).toContain('Receipt for the 2026-08-01 transfer: Missing')
    expect(html).toContain('Bank details are not included.')
  })

  it('never shows bank details or a date of birth, anywhere in the pack', () => {
    const entries = build()
    const zip = zipBytes(entries)
    const all = [new TextDecoder('latin1').decode(zip), new TextDecoder().decode(zip), entries.map((e) => e.name).join('\n'), htmlOf(entries)].join('\n')
    const secrets = [
      ACCOUNT,
      ACCOUNT_2,
      '445566778899',
      '4455 6677 8899',
      IFSC,
      'OTHR0009999',
      HOLDER,
      'Another Holder',
      BIRTH,
      BIRTH_2,
      'Sample Bank',
      'Other Bank',
      'Sample Branch',
      'Main account',
      '4321',
      'Savings',
    ]
    for (const secret of secrets) expect(all.includes(secret), secret).toBe(false)
    expect(all).not.toMatch(/ifsc|account number|date of birth|born/i)
    // The service column was kept, with the secret parts struck out.
    expect(htmlOf(entries)).toContain('<td>Bank to ••• •••</td>')
  })

  it('escapes names in the page and cleans them for folders', () => {
    const withDoc = { ...sister, docs: { relationship: 'f-rel' } }
    const entries = build([withDoc])
    const html = htmlOf(entries)
    expect(html).not.toContain('<b>Thangachi</b>')
    expect(html).toContain('&lt;b&gt;Thangachi&lt;/b&gt; &amp; &quot;co&quot;')
    expect(entries[1].name).toBe('b Thangachi b & co/relationship-1.pdf')
    expect(html).toContain('href="b%20Thangachi%20b%20%26%20co/relationship-1.pdf"')
  })

  it('keeps two people with the same name apart, and says when a file is not there', () => {
    const twin = { ...father, id: 'p9', docs: { relationship: 'f-gone', translation: 'not-needed' } }
    const cards = cardsFor([father, twin])
    const entries = yearPackEntries({ year: YEAR, cards, files, fileBytes: new Map(Object.entries(fileBytes)) })
    expect(entries.some((e) => e.name.startsWith('Appa/'))).toBe(true)
    expect(entries.some((e) => e.name.startsWith('Appa-2/'))).toBe(false)
    expect(htmlOf(entries)).toContain('Relationship proof: Attached, but the file could not be found')
  })

  it('works for a year with no rules, without a status', () => {
    const cards = [{ person: father, status: null, yearTransfers: transfers.filter((t) => t.taxPersonId === 'p1' && sentYear(t) === YEAR), plans: [] }]
    const html = htmlOf(yearPackEntries({ year: YEAR, cards, files, fileBytes, rules: null }))
    expect(html).toContain('No checked tax rules for 2026.')
    expect(html).toContain('Not checked')
    expect(html).toContain('<td>58</td>')
  })

  it('makes safe folder names', () => {
    expect(safeFileName('  ../..\\evil:name?.  ')).toBe('evil name')
    expect(safeFileName('con')).toBe('_con')
    expect(safeFileName('...')).toBe('person')
    expect(safeFileName('அம்மா')).toBe('அம்மா')
    expect(safeFileName('x'.repeat(100))).toHaveLength(40)
  })
})
