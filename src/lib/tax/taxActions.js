// Building the writes for the Tax tab's documents and people.
//
// Every function returns operations for queueOps, so a file, its pieces and the
// link to it (on a person or a transfer) land in one batch or not at all.
import { fetchDocsOnce } from '../firestore'
import { fileDeleteOps, fileKind, fileProblem, fileSaveOps, photoBytes, readFile } from './files'

export const newFileId = () => globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 20)

// Where a document hangs: a slot on a person, or a field on a transfer.
//   { person: id, slot: 'relationship' | 'translation' | 'exception' }
//   { transfer: id, field: 'receiptFileId' | 'translationFileId' }
//   { certificate: year }   the year's tax certificate (its record must exist)
const linkOp = (link, value) =>
  link.person
    ? { op: 'update', name: 'taxPeople', id: link.person, data: { [`docs.${link.slot}`]: value } }
    : link.certificate
      ? { op: 'update', name: 'taxCertificates', id: String(link.certificate), data: { fileId: value } }
      : { op: 'update', name: 'transfers', id: link.transfer, data: { [link.field]: value } }

// The bytes to store for a picked file: a PDF exactly as it is, a photo
// shrunk only if over the limit.
export async function bytesForUpload(file) {
  const kind = fileKind(file)
  const problem = fileProblem({ kind, size: file.size })
  if (problem) throw new Error(problem)
  if (kind === 'pdf') return { bytes: new Uint8Array(await file.arrayBuffer()), mime: 'application/pdf' }
  const photo = await photoBytes(file)
  return { bytes: photo.bytes, mime: photo.mime }
}

// Upload, link, and remove the file it replaces, together.
export async function uploadOps({ name, bytes, mime, kind, personId = null, year = null, link, replaces = null }, key) {
  const fileId = newFileId()
  const ops = await fileSaveOps({ fileId, name, mime, bytes, kind, personId, year }, key)
  return { fileId, ops: [...ops, linkOp(link, fileId), ...(replaces ? fileDeleteOps(replaces) : [])] }
}

// Remove a document and clear its link. With no header (the file record is
// already gone), only the link is cleared.
export const removeOps = (header, link) => [...(header ? fileDeleteOps(header) : []), linkOp(link, null)]

// Mark a person's document slot as not needed (or needed again).
export const notNeededOps = (personId, slot, notNeeded) => [linkOp({ person: personId, slot }, notNeeded ? 'not-needed' : null)]

// A person, the documents in their own slots, and their name on transfers
// (set to nobody, so those transfers count for no one until linked again).
// Receipts stay with their transfers.
export function personDeleteOps(person, files = [], transfers = []) {
  const own = new Set(Object.values(person.docs || {}).filter((v) => v && v !== 'not-needed'))
  return [
    { op: 'delete', name: 'taxPeople', id: person.id },
    ...files.filter((f) => own.has(f.id)).flatMap(fileDeleteOps),
    ...transfers.filter((t) => t.taxPersonId === person.id).map((t) => ({ op: 'update', name: 'transfers', id: t.id, data: { taxPersonId: null } })),
  ]
}

// Downloads one document's pieces (by id, never the whole collection) and
// decrypts them on the phone.
export async function openTaxFile(uid, header, key) {
  const ids = Array.from({ length: header.chunks || 0 }, (_, i) => `${header.id}-${i}`)
  const chunks = await fetchDocsOnce(uid, 'taxFileChunks', ids)
  return readFile(header, chunks, key)
}
