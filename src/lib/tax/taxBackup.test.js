import { describe, expect, it } from 'vitest'
import { fileSaveOps, readFile } from './files'
import { TAX_COLLECTIONS, TRANSFER_TAX_KEYS, certificateRecord, openCertificate, openPerson, personRecord } from './taxModel'
import {
  BACKUP_FORMAT,
  BATCH_BYTES,
  BATCH_OPS,
  backupDocument,
  backupKeyCheck,
  backupSummary,
  decodeValue,
  deleteAllOps,
  encodeValue,
  incompleteFiles,
  opBatches,
  parseBackup,
  restoreOps,
  validateBackup,
} from './taxBackup'
import { createVault, unlockVault } from './vault'

// Every name, number and date here is made up.
const PASS = 'Mango-river-quiet-42'
const ACCOUNT = '000987654321'
const SECRETS = [ACCOUNT, 'SAMP0001234', 'Test Holder', '1968-05-10', 'receipt-for-appa.pdf', 'made-up receipt body', PASS]

// Shaped like a Firestore Timestamp.
class Stamp {
  constructor(seconds, nanoseconds) {
    this.seconds = seconds
    this.nanoseconds = nanoseconds
  }
  toDate() {
    return new Date(this.seconds * 1000 + this.nanoseconds / 1e6)
  }
}
const stamp = (s, n) => new Stamp(s, n)
const NOW = new Stamp(1_800_000_000, 123_456_789)

async function world() {
  const { meta, key } = await createVault(PASS)
  const person = await personRecord(
    { nickname: 'Appa', relation: 'father', birth: '1968-05-10', bank: { holder: 'Test Holder', bank: 'Sample Bank', ifsc: 'SAMP0001234', number: ACCOUNT }, docs: { relationship: 'file1' } },
    key
  )
  const body = new TextEncoder().encode('made-up receipt body')
  const fileOps = await fileSaveOps({ fileId: 'file1', name: 'receipt-for-appa.pdf', mime: 'application/pdf', bytes: body, kind: 'relationship', personId: 'p1' }, key)
  const withStamps = (data) => ({ ...data, date: NOW, createdAt: NOW, updatedAt: NOW })
  const collections = {
    taxVault: [{ id: 'main', ...withStamps(meta) }],
    taxPeople: [{ id: 'p1', ...withStamps(person) }],
    taxPlans: [{ id: 'pl1', ...withStamps({ personId: 'p1', year: 2026, on: '2026-07-01', amount: 100000, note: '' }) }],
    taxFiles: fileOps.filter((o) => o.name === 'taxFiles').map((o) => ({ id: o.id, ...withStamps(o.data) })),
    taxFileChunks: fileOps.filter((o) => o.name === 'taxFileChunks').map((o) => ({ id: o.id, ...withStamps(o.data) })),
    taxCertificates: [{ id: 'c2026', ...withStamps(await certificateRecord(2026, { gross: 5_432_100, incomeTax: 123_400 }, key)) }],
    taxDeadlines: [{ id: 'd1', ...withStamps({ title: 'Year-end form', due: new Date('2026-11-20T00:00:00Z') }) }],
  }
  const transfers = [
    { id: 't1', date: NOW, amountSent: 200000, recipient: 'Parents', taxPersonId: 'p1', route: 'nre', taxOfficeConfirmed: { on: '2026-05-20', note: 'Asked' }, receiptFileId: 'file1', receiptChecks: { myName: true, receiverName: true, date: true, amount: false } },
    { id: 't2', date: NOW, amountSent: 5000, recipient: 'Friend' },
    { id: 't3', date: NOW, amountSent: 7000, taxIgnore: true, route: null },
  ]
  return { meta, key, collections, transfers }
}

// A tiny stand-in for the database: applies batches the way queueOps would.
function apply(store, batches) {
  for (const ops of batches) {
    for (const o of ops) {
      store[o.name] = store[o.name] || []
      if (o.op === 'set') store[o.name] = [...store[o.name].filter((d) => d.id !== o.id), { id: o.id, ...o.data }]
      else if (o.op === 'delete') store[o.name] = store[o.name].filter((d) => d.id !== o.id)
      else store[o.name] = store[o.name].map((d) => (d.id === o.id ? { ...d, ...o.data } : d))
    }
  }
  return store
}

describe('dates in a backup file', () => {
  it('carries a Timestamp and a Date through JSON exactly', () => {
    const value = { a: NOW, list: [{ when: new Date('2026-03-10T03:00:00.123Z') }], n: 1, s: 'x', b: false, nothing: null, skip: undefined }
    const text = JSON.stringify(encodeValue(value))
    expect(text).toContain('"__ts":[1800000000,123456789]')
    const back = decodeValue(JSON.parse(text), stamp)
    expect(back.a).toBeInstanceOf(Stamp)
    expect(back.a).toEqual(NOW)
    expect(back.list[0].when).toEqual(new Date('2026-03-10T03:00:00.123Z'))
    expect(back).not.toHaveProperty('skip')
    // Without a Timestamp maker, a Date to the millisecond.
    expect(decodeValue(JSON.parse(text)).a).toEqual(new Date(1_800_000_000_123))
  })

  it('refuses what a file cannot hold', () => {
    expect(() => encodeValue({ n: Number.NaN })).toThrow(/number/)
    expect(() => encodeValue({ d: new Date('nope') })).toThrow(/date/)
    expect(() => encodeValue({ m: new Map() })).toThrow(/cannot be saved/)
  })
})

describe('tax backup', () => {
  it('copies every tax collection as stored, still encrypted', async () => {
    const { collections, transfers } = await world()
    const backup = backupDocument(collections, { madeAt: new Date('2026-12-26T01:02:03Z'), transfers })
    expect(backup).toMatchObject({ format: 'mvs-tax-backup', version: 1, madeAt: '2026-12-26T01:02:03.000Z' })
    expect(Object.keys(backup.collections)).toEqual(TAX_COLLECTIONS)
    for (const name of TAX_COLLECTIONS) expect(backup.collections[name]).toHaveLength(collections[name].length)
    const text = JSON.stringify(backup)
    for (const secret of SECRETS) expect(text.includes(secret), secret).toBe(false)
    // Plain parts are plain, and the file says nothing else about transfers.
    expect(text).toContain('"nickname":"Appa"')
    expect(text).not.toContain('Parents')
    expect(text).not.toContain('amountSent')
    expect(backup.transferTax.map((t) => t.id)).toEqual(['t1', 't3'])
    expect(Object.keys(backup.transferTax[0]).every((k) => k === 'id' || TRANSFER_TAX_KEYS.includes(k))).toBe(true)
    expect(backupSummary(backup)).toEqual({ madeOn: '2026-12-26', hasVault: true, people: 1, plans: 1, documents: 1, certificates: 1, deadlines: 1, transferLinks: 2, records: 7 })
  }, 30000)

  it('refuses to make a partial backup', async () => {
    const { collections } = await world()
    const { taxFileChunks: _gone, ...partial } = collections
    expect(() => backupDocument(partial)).toThrow(/could not read all/i)
    expect(() => backupDocument({ ...collections, taxPeople: [{ nickname: 'no id' }] })).toThrow(/no usable id/i)
    expect(incompleteFiles(collections)).toBe(0)
    expect(incompleteFiles(partial)).toBe(1)
  }, 30000)

  it('restores into an empty account and opens with the same passphrase', async () => {
    const { collections, transfers } = await world()
    const file = JSON.stringify(backupDocument(collections, { transfers }))
    const backup = parseBackup(file)
    const batches = restoreOps(backup, { transferIds: ['t1'], timestamp: stamp })
    const bare = transfers.map(({ id, date, amountSent, recipient }) => ({ id, date, amountSent, recipient }))
    const store = apply({ transfers: bare }, batches)

    for (const name of TAX_COLLECTIONS) {
      const sort = (rows) => [...rows].sort((a, b) => a.id.localeCompare(b.id))
      expect(sort(store[name])).toEqual(sort(collections[name]))
    }
    expect(store.taxPeople[0].date).toBeInstanceOf(Stamp)

    // A fresh unlock with the passphrase, as on a new phone.
    const key = await unlockVault(store.taxVault[0], PASS)
    const person = await openPerson(store.taxPeople[0], key)
    expect(person.birth).toBe('1968-05-10')
    expect(person.bank.number).toBe(ACCOUNT)
    const doc = await readFile(store.taxFiles[0], store.taxFileChunks, key)
    expect(doc.name).toBe('receipt-for-appa.pdf')
    expect(new TextDecoder().decode(doc.bytes)).toBe('made-up receipt body')
    expect((await openCertificate(store.taxCertificates[0], key)).gross).toBe(5_432_100)

    // Tax fields go back on the transfer that still exists, and only there.
    const t1 = store.transfers.find((t) => t.id === 't1')
    expect(t1).toMatchObject({ amountSent: 200000, recipient: 'Parents', taxPersonId: 'p1', route: 'nre', receiptFileId: 'file1', taxOfficeConfirmed: { on: '2026-05-20', note: 'Asked' } })
    expect(store.transfers.find((t) => t.id === 't3')).not.toHaveProperty('taxIgnore')
    const updates = batches.flat().filter((o) => o.op === 'update')
    expect(updates).toHaveLength(1)
    expect(Object.keys(updates[0].data).sort()).toEqual([...TRANSFER_TAX_KEYS].sort())
  }, 30000)

  it('can leave the current vault record alone', async () => {
    const { collections, key } = await world()
    const backup = backupDocument(collections)
    expect(await backupKeyCheck(backup, key)).toBe('same')
    const other = await createVault('Another-long-passphrase-77')
    expect(await backupKeyCheck(backup, other.key)).toBe('different')
    expect(await backupKeyCheck(backupDocument({ ...collections, taxPeople: [], taxFiles: [], taxFileChunks: [], taxCertificates: [] }), other.key)).toBe('none')
    const ops = restoreOps(backup, { keepVault: true }).flat()
    expect(ops.some((o) => o.name === 'taxVault')).toBe(false)
    expect(ops.every((o) => o.op === 'set')).toBe(true)
  }, 30000)

  it('keeps batches under the limits, with a document and its pieces together', () => {
    const sealed = { v: 1, iv: 'aaaa', ct: 'bbbb' }
    const piece = 'x'.repeat(700_000)
    const files = Array.from({ length: 6 }, (_, f) => ({ id: `f${f}`, kind: 'receipt', chunks: 4, cipherBytes: 1, iv: 'aaaa', meta: sealed }))
    const chunks = files.flatMap((f) => Array.from({ length: 4 }, (_, i) => ({ id: `${f.id}-${i}`, fileId: f.id, i, data: piece })))
    const plans = Array.from({ length: 900 }, (_, i) => ({ id: `pl${i}`, personId: 'p1', year: 2026, on: '2026-07-01', amount: i }))
    const backup = { format: BACKUP_FORMAT, version: 1, madeAt: '2026-12-26T00:00:00.000Z', collections: { taxPlans: plans, taxFiles: files, taxFileChunks: chunks } }
    const batches = restoreOps(backup)
    expect(batches.flat()).toHaveLength(900 + 6 + 24)
    for (const ops of batches) {
      expect(ops.length).toBeLessThanOrEqual(BATCH_OPS)
      expect(ops.length).toBeLessThan(500)
      expect(ops.reduce((s, o) => s + JSON.stringify(o.data).length, 0)).toBeLessThanOrEqual(BATCH_BYTES)
      expect(ops.every((o) => !('size' in o))).toBe(true)
      // No document is split across two batches.
      for (const header of ops.filter((o) => o.name === 'taxFiles')) {
        expect(ops.filter((o) => o.name === 'taxFileChunks' && o.data.fileId === header.id)).toHaveLength(4)
      }
    }
    expect(opBatches(Array.from({ length: 1001 }, (_, i) => ({ op: 'delete', name: 'taxPlans', id: `x${i}` }))).map((b) => b.length)).toEqual([400, 400, 201])
  })

  it('rejects a wrong or unsafe file before writing anything', async () => {
    const { collections } = await world()
    const good = () => JSON.parse(JSON.stringify(backupDocument(collections)))
    const bad = (change, message) => {
      const b = good()
      change(b)
      expect(() => restoreOps(b)).toThrow(message)
    }
    expect(() => parseBackup('not json')).toThrow(/not a tax backup/i)
    expect(() => parseBackup('[]')).toThrow(/not a tax backup/i)
    expect(() => parseBackup(JSON.stringify({ app: 'myvaravuselavu', version: 1, collections: {} }))).toThrow(/not a tax backup/i)
    bad((b) => (b.version = 2), /version 2/)
    bad((b) => (b.madeAt = 'soon'), /no valid date/)
    bad((b) => (b.collections.expenses = []), /not tax data: expenses/)
    bad((b) => (b.collections.transfers = [{ id: 't1', amountSent: 1 }]), /not tax data/)
    bad((b) => (b.collections.taxPeople = {}), /not a list/)
    for (const id of ['', 'a/b', '..', '.', '__x__', ' p1', 5, null]) bad((b) => (b.collections.taxPeople[0].id = id), /bad id/)
    bad((b) => b.collections.taxPeople.push({ ...b.collections.taxPeople[0] }), /twice/)
    bad((b) => (b.collections.taxPeople[0].date = { __ts: ['x', 0] }), /bad date/)
    bad((b) => (b.collections.taxPeople[0].date = { __ts: [1, 0], extra: 1 }), /bad date/)
    bad((b) => (b.collections.taxDeadlines[0].due = { __date: 'x' }), /bad date/)
    bad((b) => (b.collections.taxVault[0].id = 'second'), /vault record/)
    bad((b) => delete b.collections.taxVault[0].wrappedKey, /vault record/)
    bad((b) => (b.collections.taxFileChunks[0].data = 5), /document piece/)
    bad((b) => (b.collections.taxFiles[0].meta = 'plain'), /document record/)
    bad((b) => (b.transferTax = [{ id: 't1', amountSent: 0 }]), /more than the tax fields/)
    bad((b) => (b.transferTax = [{ id: 'a/b', route: 'direct' }]), /bad id/)
    expect(validateBackup(good())).toBeTruthy()
  }, 30000)

  it('deletes every tax record, clears tax fields on transfers, and leaves the transfers', async () => {
    const { collections, transfers } = await world()
    const ops = deleteAllOps(collections, { transfers })
    const total = TAX_COLLECTIONS.reduce((s, n) => s + collections[n].length, 0)
    expect(ops.filter((o) => o.op === 'delete')).toHaveLength(total)
    expect(ops.at(-1)).toEqual({ op: 'delete', name: 'taxVault', id: 'main' })
    expect(ops.some((o) => o.op === 'delete' && o.name === 'transfers')).toBe(false)
    const updates = ops.filter((o) => o.op === 'update')
    expect(updates.map((o) => o.id)).toEqual(['t1', 't3'])
    for (const u of updates) {
      expect(u.name).toBe('transfers')
      expect(Object.keys(u.data).sort()).toEqual([...TRANSFER_TAX_KEYS].sort())
      expect(Object.values(u.data).every((v) => v === null)).toBe(true)
    }
    const store = apply({ ...collections, transfers }, opBatches(ops))
    for (const name of TAX_COLLECTIONS) expect(store[name]).toEqual([])
    expect(store.transfers).toHaveLength(3)
    expect(store.transfers[0]).toMatchObject({ amountSent: 200000, recipient: 'Parents', taxPersonId: null, receiptFileId: null })
  }, 30000)
})
