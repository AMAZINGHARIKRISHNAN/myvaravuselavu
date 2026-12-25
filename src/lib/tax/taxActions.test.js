import { beforeAll, describe, expect, it, vi } from 'vitest'

// Made-up data only.
const stored = new Map()
vi.mock('../firestore', () => ({
  fetchDocsOnce: vi.fn(async (_uid, _name, ids) => ids.filter((id) => stored.has(id)).map((id) => ({ id, ...stored.get(id) }))),
}))

const { fetchDocsOnce } = await import('../firestore')
const { notNeededOps, openTaxFile, personDeleteOps, removeOps, uploadOps } = await import('./taxActions')
const { TRANSFER_TAX_KEYS, transferTaxUpdate } = await import('./taxModel')
const { CHUNK_BYTES } = await import('./files')

let key
beforeAll(async () => {
  key = await globalThis.crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
})

const bytes = (n) => Uint8Array.from({ length: n }, (_, i) => (i * 7) % 251)

describe('uploadOps', () => {
  it('saves the file, its pieces and the link to a person together', async () => {
    const { fileId, ops } = await uploadOps(
      { name: 'proof.pdf', bytes: bytes(1000), mime: 'application/pdf', kind: 'relationship', personId: 'p1', link: { person: 'p1', slot: 'relationship' } },
      key
    )
    expect(ops[0]).toMatchObject({ op: 'set', name: 'taxFiles', id: fileId })
    expect(ops[1]).toMatchObject({ op: 'set', name: 'taxFileChunks', id: `${fileId}-0` })
    expect(ops.at(-1)).toEqual({ op: 'update', name: 'taxPeople', id: 'p1', data: { 'docs.relationship': fileId } })
    // The file name is sealed, never in plain text.
    expect(JSON.stringify(ops)).not.toContain('proof.pdf')
  })

  it('links a receipt to its transfer and deletes the file it replaces', async () => {
    const old = { id: 'oldfile', chunks: 2 }
    const { fileId, ops } = await uploadOps(
      { name: 'r.jpg', bytes: bytes(CHUNK_BYTES + 10), mime: 'image/jpeg', kind: 'receipt', link: { transfer: 't1', field: 'receiptFileId' }, replaces: old },
      key
    )
    expect(ops.filter((o) => o.name === 'taxFileChunks' && o.op === 'set')).toHaveLength(2)
    expect(ops).toContainEqual({ op: 'update', name: 'transfers', id: 't1', data: { receiptFileId: fileId } })
    expect(ops).toContainEqual({ op: 'delete', name: 'taxFiles', id: 'oldfile' })
    expect(ops).toContainEqual({ op: 'delete', name: 'taxFileChunks', id: 'oldfile-1' })
  })

  it('reads back what it saved, fetching only that file’s pieces', async () => {
    const original = bytes(CHUNK_BYTES * 2 + 5)
    const { fileId, ops } = await uploadOps(
      { name: 'big.pdf', bytes: original, mime: 'application/pdf', kind: 'receipt', link: { transfer: 't1', field: 'receiptFileId' } },
      key
    )
    for (const o of ops.filter((x) => x.op === 'set')) stored.set(o.id, o.data)
    const header = { id: fileId, ...stored.get(fileId) }
    const file = await openTaxFile('u1', header, key)
    expect(fetchDocsOnce).toHaveBeenLastCalledWith('u1', 'taxFileChunks', [`${fileId}-0`, `${fileId}-1`, `${fileId}-2`])
    expect(file.name).toBe('big.pdf')
    expect(file.bytes.length).toBe(original.length)
    expect(file.bytes.every((b, i) => b === original[i])).toBe(true)
  })
})

describe('removing and skipping documents', () => {
  it('deletes the file and every piece, and clears the link', () => {
    expect(removeOps({ id: 'f1', chunks: 2 }, { person: 'p1', slot: 'translation' })).toEqual([
      { op: 'delete', name: 'taxFiles', id: 'f1' },
      { op: 'delete', name: 'taxFileChunks', id: 'f1-0' },
      { op: 'delete', name: 'taxFileChunks', id: 'f1-1' },
      { op: 'update', name: 'taxPeople', id: 'p1', data: { 'docs.translation': null } },
    ])
  })

  it('only clears the link when the file record is already gone', () => {
    expect(removeOps(null, { transfer: 't1', field: 'receiptFileId' })).toEqual([{ op: 'update', name: 'transfers', id: 't1', data: { receiptFileId: null } }])
  })

  it('marks a slot as not needed, and needed again', () => {
    expect(notNeededOps('p1', 'translation', true)[0].data).toEqual({ 'docs.translation': 'not-needed' })
    expect(notNeededOps('p1', 'translation', false)[0].data).toEqual({ 'docs.translation': null })
  })
})

describe('personDeleteOps', () => {
  it('deletes the person and their own documents, and unlinks their transfers', () => {
    const person = { id: 'p1', docs: { relationship: 'f1', translation: 'not-needed', exception: null } }
    const files = [
      { id: 'f1', chunks: 1, personId: 'p1' },
      { id: 'r1', chunks: 1, personId: 'p1' }, // a receipt: stays with its transfer
      { id: 'f9', chunks: 1, personId: 'p2' },
    ]
    const transfers = [
      { id: 't1', taxPersonId: 'p1' },
      { id: 't2', taxPersonId: 'p2' },
    ]
    expect(personDeleteOps(person, files, transfers)).toEqual([
      { op: 'delete', name: 'taxPeople', id: 'p1' },
      { op: 'delete', name: 'taxFiles', id: 'f1' },
      { op: 'delete', name: 'taxFileChunks', id: 'f1-0' },
      { op: 'update', name: 'transfers', id: 't1', data: { taxPersonId: null } },
    ])
  })
})

describe('transferTaxUpdate', () => {
  it('writes every tax field, null when cleared, and nothing else', () => {
    const data = transferTaxUpdate({ taxPersonId: 'p1', route: 'direct', amountSent: 1, note: 'x', taxOfficeConfirmed: { on: '2026-03-01', note: 'n' } })
    expect(Object.keys(data).sort()).toEqual([...TRANSFER_TAX_KEYS].sort())
    expect(data.taxPersonId).toBe('p1')
    expect(data.route).toBe('direct')
    // A confirmation only stays on a route that needs one.
    expect(data.taxOfficeConfirmed).toBeNull()
    expect(data.receiptFileId).toBeNull()
  })

  it('keeps a confirmation on an NRE route', () => {
    const data = transferTaxUpdate({ route: 'nre', taxOfficeConfirmed: { on: '2026-03-01', note: 'Asked at the counter' } })
    expect(data.taxOfficeConfirmed).toEqual({ on: '2026-03-01', note: 'Asked at the counter' })
  })
})
