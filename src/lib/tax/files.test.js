import { beforeAll, describe, expect, it } from 'vitest'
import { CHUNK_BYTES, FIRESTORE_DOC_LIMIT, MAX_FILE_BYTES, PHOTO_STEPS, SAFE_DOC_BYTES, docSize, fileDeleteOps, fileKind, fileProblem, fileSaveOps, readFile } from './files'
import { createVault } from './vault'

let key
beforeAll(async () => {
  ;({ key } = await createVault('test pass phrase for files'))
}, 30_000)

// Made-up file bytes, filled with a pattern so they are easy to compare.
const bytesOf = (n) => {
  const out = new Uint8Array(n)
  for (let i = 0; i < n; i++) out[i] = (i * 31 + 7) & 0xff
  return out
}
const UID = 'x'.repeat(28)
const stored = (ops) => {
  const header = { id: ops[0].id, ...ops[0].data }
  const chunks = ops.slice(1).map((o) => o.data)
  return { header, chunks }
}

describe('saving a document', () => {
  it('splits the biggest allowed file into pieces well under 1 MiB each', async () => {
    const ops = await fileSaveOps({ fileId: 'f1', name: 'receipt.pdf', mime: 'application/pdf', bytes: bytesOf(MAX_FILE_BYTES), kind: 'receipt' }, key)
    expect(ops[0]).toMatchObject({ op: 'set', name: 'taxFiles', id: 'f1' })
    expect(ops.slice(1).every((o) => o.name === 'taxFileChunks')).toBe(true)
    expect(ops[0].data.chunks).toBe(ops.length - 1)
    for (const o of ops) {
      const size = docSize(`users/${UID}/${o.name}/${o.id}`, o.data)
      expect(size).toBeLessThan(SAFE_DOC_BYTES)
      expect(size).toBeLessThan(FIRESTORE_DOC_LIMIT)
    }
    expect(CHUNK_BYTES * (4 / 3)).toBeLessThan(SAFE_DOC_BYTES)
  })

  it('gives back the exact bytes: a PDF is never recompressed', async () => {
    const original = bytesOf(1_234_567)
    const ops = await fileSaveOps({ fileId: 'f2', name: 'proof.pdf', mime: 'application/pdf', bytes: original, kind: 'relationship', personId: 'dad' }, key)
    const { header, chunks } = stored(ops)
    const back = await readFile(header, chunks, key)
    expect(back.name).toBe('proof.pdf')
    expect(back.size).toBe(original.length)
    // A plain loop: toEqual on a million bytes takes many seconds.
    expect(back.bytes.length === original.length && back.bytes.every((b, i) => b === original[i])).toBe(true)
  })

  it('keeps the file name and type sealed', async () => {
    const ops = await fileSaveOps({ fileId: 'f3', name: 'Appa bank letter.pdf', mime: 'application/pdf', bytes: bytesOf(10), kind: 'receipt' }, key)
    expect(JSON.stringify(ops[0].data)).not.toContain('Appa')
  })

  it('refuses a file with a missing or damaged piece', async () => {
    const ops = await fileSaveOps({ fileId: 'f4', name: 'a.pdf', mime: 'application/pdf', bytes: bytesOf(1_200_000), kind: 'receipt' }, key)
    const { header, chunks } = stored(ops)
    await expect(readFile(header, chunks.slice(0, -1), key)).rejects.toThrow(/incomplete/)
    const damaged = chunks.map((c, i) => (i === 0 ? { ...c, data: `A${c.data.slice(1)}` } : c))
    await expect(readFile(header, damaged, key)).rejects.toThrow(/could not decrypt/i)
  })

  it('deletes the header and every piece together', async () => {
    const ops = await fileSaveOps({ fileId: 'f5', name: 'a.pdf', mime: 'application/pdf', bytes: bytesOf(1_100_000), kind: 'receipt' }, key)
    const del = fileDeleteOps({ id: 'f5', chunks: ops[0].data.chunks })
    expect(del.map((o) => o.id).sort()).toEqual(ops.map((o) => o.id).sort())
  })

  it('refuses a file over the limit or of an unknown kind', async () => {
    await expect(fileSaveOps({ fileId: 'f6', name: 'a', mime: 'application/pdf', bytes: bytesOf(MAX_FILE_BYTES + 1), kind: 'receipt' }, key)).rejects.toThrow(/limited/)
    await expect(fileSaveOps({ fileId: 'f7', name: 'a', mime: 'x', bytes: bytesOf(5), kind: 'secret' }, key)).rejects.toThrow(/kind/)
  })
})

describe('what can be stored', () => {
  it('tells a large PDF apart, and does not shrink it', () => {
    expect(fileKind({ type: 'application/pdf', name: 'a.pdf' })).toBe('pdf')
    expect(fileKind({ type: 'image/jpeg', name: 'a.jpg' })).toBe('photo')
    expect(fileProblem({ kind: 'pdf', size: MAX_FILE_BYTES + 1 })).toMatch(/not shrunk/)
    expect(fileProblem({ kind: 'photo', size: MAX_FILE_BYTES * 3 })).toBeNull()
    expect(fileProblem({ kind: 'other', size: 10 })).toMatch(/PDF or a photo/)
  })

  it('never shrinks a photo below 1,600 pixels or quality 0.7', () => {
    for (const s of PHOTO_STEPS) {
      expect(s.dim).toBeGreaterThanOrEqual(1600)
      expect(s.q).toBeGreaterThanOrEqual(0.7)
    }
  })
})
