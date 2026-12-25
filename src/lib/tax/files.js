// Documents for the Tax tab (receipts, relationship proof, translations,
// certificates), stored encrypted in Firestore.
//
// The free plan has no file storage, so a file is encrypted on the phone and
// split into pieces, each well under Firestore's 1 MiB document limit with
// every overhead counted. The header and all its pieces go in ONE batch: the
// server takes the whole file or none of it, so a failed upload never leaves
// half a file behind.
//
// PDFs are stored exactly as picked, never recompressed. Photos are shrunk
// only when over the limit, and never below 1,600 pixels on the long side, so
// names, dates and amounts stay readable.
import { fromBase64, open, openBytes, seal, sealBytes, toBase64 } from './vault'
import { DOC_KINDS, SEAL_LABELS } from './taxModel'

export const MAX_FILE_BYTES = 2 * 1024 * 1024
// Encrypted bytes per piece. As base64 that is 699,052 characters.
export const CHUNK_BYTES = 512 * 1024
export const FIRESTORE_DOC_LIMIT = 1_048_576
// Pieces must stay under this, leaving room for anything Firestore adds.
export const SAFE_DOC_BYTES = 900_000

const PDF = 'application/pdf'
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']

// Largest first; the first that fits is kept.
export const PHOTO_STEPS = [
  { dim: 2400, q: 0.85 },
  { dim: 2000, q: 0.82 },
  { dim: 1800, q: 0.78 },
  { dim: 1600, q: 0.72 },
]

const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`

export function fileKind(file) {
  const type = String(file?.type || '').toLowerCase()
  const name = String(file?.name || '').toLowerCase()
  if (type === PDF || name.endsWith('.pdf')) return 'pdf'
  if (PHOTO_TYPES.includes(type) || /\.(jpe?g|png|webp|heic|heif)$/.test(name)) return 'photo'
  return 'other'
}

// Why a file cannot be stored as it is, or null.
export function fileProblem({ kind, size }) {
  if (kind === 'other') return 'Use a PDF or a photo.'
  if (kind === 'pdf' && size > MAX_FILE_BYTES) {
    return `This PDF is ${mb(size)}; the limit is ${mb(MAX_FILE_BYTES)}. PDFs are not shrunk, because that can blur the text. Save just the pages needed and try again.`
  }
  return null
}

// Firestore's own way of counting a document's size: path, field names and
// values, plus fixed overheads.
export function docSize(path, data) {
  const str = (s) => new TextEncoder().encode(s).length + 1
  const value = (v) => {
    if (v === null || v === undefined) return 1
    if (typeof v === 'boolean') return 1
    if (typeof v === 'number') return 8
    if (typeof v === 'string') return str(v)
    if (v instanceof Date || typeof v?.toDate === 'function') return 8
    if (Array.isArray(v)) return v.reduce((s, x) => s + value(x), 0)
    if (typeof v === 'object') return Object.entries(v).reduce((s, [k, x]) => s + str(k) + value(x), 0)
    return 8
  }
  const name = path.split('/').reduce((s, seg) => s + str(seg), 0) + 16
  // Generous allowance for date, createdAt and updatedAt added when saved.
  const stamps = 3 * (str('updatedAt') + 8)
  return name + value(data) + stamps + 32
}

// The operations that save one file: a header and its pieces, for queueOps.
export async function fileSaveOps({ fileId, name, mime, bytes, kind, personId = null, year = null }, key, uidForSize = 'u'.repeat(28)) {
  if (!DOC_KINDS.includes(kind)) throw new Error('Unknown document kind.')
  const size = bytes.byteLength
  if (size === 0) throw new Error('That file is empty.')
  if (size > MAX_FILE_BYTES) throw new Error(`Files are limited to ${mb(MAX_FILE_BYTES)}.`)
  const { iv, ct } = await sealBytes(key, bytes, `${SEAL_LABELS.fileBody}:${fileId}`)
  const pieces = []
  for (let i = 0; i < ct.length; i += CHUNK_BYTES) pieces.push(ct.subarray(i, i + CHUNK_BYTES))
  const chunkOps = pieces.map((piece, i) => {
    const data = { fileId, i, data: toBase64(piece) }
    const id = `${fileId}-${i}`
    if (docSize(`users/${uidForSize}/taxFileChunks/${id}`, data) > SAFE_DOC_BYTES) throw new Error('A file piece would be too large to save.')
    return { op: 'set', name: 'taxFileChunks', id, data }
  })
  const header = {
    kind,
    personId,
    year,
    chunks: pieces.length,
    cipherBytes: ct.length,
    iv: toBase64(iv),
    meta: await seal(key, { name: String(name || 'document').slice(0, 120), mime: String(mime || ''), size }, `${SEAL_LABELS.fileMeta}:${fileId}`),
  }
  return [{ op: 'set', name: 'taxFiles', id: fileId, data: header }, ...chunkOps]
}

// Puts a file back together and decrypts it. Refuses a file with a missing,
// extra or damaged piece (AES-GCM checks every byte).
export async function readFile(header, chunks, key) {
  const fileId = header.id
  const mine = chunks.filter((c) => c.fileId === fileId).sort((a, b) => a.i - b.i)
  if (mine.length !== header.chunks || mine.some((c, i) => c.i !== i)) throw new Error('This document is incomplete. Upload it again.')
  const parts = mine.map((c) => fromBase64(c.data))
  const total = parts.reduce((s, p) => s + p.length, 0)
  if (total !== header.cipherBytes) throw new Error('This document is incomplete. Upload it again.')
  const ct = new Uint8Array(total)
  let at = 0
  for (const p of parts) {
    ct.set(p, at)
    at += p.length
  }
  const bytes = await openBytes(key, fromBase64(header.iv), ct, `${SEAL_LABELS.fileBody}:${fileId}`)
  const meta = await open(key, header.meta, `${SEAL_LABELS.fileMeta}:${fileId}`)
  return { ...meta, bytes }
}

// Removes a file and every piece, together.
export const fileDeleteOps = (header) => [
  { op: 'delete', name: 'taxFiles', id: header.id },
  ...Array.from({ length: header.chunks || 0 }, (_, i) => ({ op: 'delete', name: 'taxFileChunks', id: `${header.id}-${i}` })),
]

// Browser only: a photo as JPEG bytes under the limit. A photo already under
// the limit is kept exactly as it is.
export async function photoBytes(file) {
  if (file.size <= MAX_FILE_BYTES) return { bytes: new Uint8Array(await file.arrayBuffer()), mime: file.type || 'image/jpeg', shrunk: false }
  const bitmap = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  try {
    for (const { dim, q } of PHOTO_STEPS) {
      const scale = Math.min(1, dim / Math.max(bitmap.width, bitmap.height))
      canvas.width = Math.round(bitmap.width * scale)
      canvas.height = Math.round(bitmap.height * scale)
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', q))
      if (blob && blob.size <= MAX_FILE_BYTES) return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: 'image/jpeg', shrunk: true }
    }
  } finally {
    bitmap.close?.()
  }
  throw new Error('This photo is too detailed to store. Crop it to the document and try again.')
}
