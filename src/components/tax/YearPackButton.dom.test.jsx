// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { renderPage } from '../../test/harness'
import ToastContainer from '../layout/ToastContainer'

// The year-end pack button, with made-up people and documents.

const { chunks, fetchDocsOnce, downloadBlob } = vi.hoisted(() => {
  const chunks = { rows: [] }
  return {
    chunks,
    fetchDocsOnce: vi.fn(async (_uid, _name, ids) => chunks.rows.filter((r) => ids.includes(r.id))),
    downloadBlob: vi.fn(),
  }
})

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, app: {} }))
vi.mock('../../lib/firestore', () => ({ fetchDocsOnce }))
vi.mock('../../lib/tax/download', () => ({ downloadBlob }))
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }))

const { default: YearPackButton } = await import('./YearPackButton')
const { lockSession, openSession } = await import('../../lib/tax/taxSession')
const { fileSaveOps } = await import('../../lib/tax/files')
const { claimStatus } = await import('../../lib/tax/family')
const { rulesFor } = await import('../../lib/tax/rules')

const ACCOUNT = '000987654321'
const bytesOf = (blob) =>
  new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(new Uint8Array(reader.result))
    reader.readAsArrayBuffer(blob)
  })

let files
let cards
beforeEach(async () => {
  vi.clearAllMocks()
  const key = await globalThis.crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  openSession(key)
  const ops = await fileSaveOps({ fileId: 'file1', name: 'proof.pdf', mime: 'application/pdf', bytes: new TextEncoder().encode('%PDF made-up proof'), kind: 'relationship', personId: 'p1' }, key)
  files = ops.filter((o) => o.name === 'taxFiles').map((o) => ({ id: o.id, ...o.data }))
  chunks.rows = ops.filter((o) => o.name === 'taxFileChunks').map((o) => ({ id: o.id, ...o.data }))
  const person = {
    id: 'p1',
    nickname: 'Appa',
    relation: 'father',
    birth: '1968-05-10',
    docs: { relationship: 'file1', translation: 'gone' },
    bank: { holder: 'Test Holder', ifsc: 'SAMP0001234', number: ACCOUNT },
  }
  const transfers = [{ id: 't1', date: new Date('2026-03-10T12:00:00+09:00'), amountSent: 100000, taxPersonId: 'p1', route: 'direct', method: 'Wise' }]
  cards = [{ person, status: claimStatus(person, transfers, 2026, rulesFor(2026)), yearTransfers: transfers, plans: [] }]
})
afterEach(() => lockSession())

const show = () =>
  renderPage(
    <>
      <YearPackButton year={2026} cards={cards} files={files} />
      <ToastContainer />
    </>
  )

describe('year-end pack button', () => {
  it('says bank details are left out, and downloads a ZIP with the summary and documents', async () => {
    show()
    expect(screen.getByText(/bank details are not included/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Year-end pack 2026' }))
    await waitFor(() => expect(downloadBlob).toHaveBeenCalled())
    const [blob, filename] = downloadBlob.mock.calls[0]
    expect(filename).toBe('tax-pack-2026.zip')
    expect(blob.type).toBe('application/zip')
    const text = new TextDecoder('latin1').decode(await bytesOf(blob))
    expect(text.startsWith('PK\u0003\u0004')).toBe(true)
    expect(text).toContain('summary.html')
    expect(text).toContain('Appa/relationship-1.pdf')
    expect(text).toContain('%PDF made-up proof')
    for (const secret of [ACCOUNT, 'SAMP0001234', 'Test Holder', '1968-05-10']) expect(text.includes(secret), secret).toBe(false)
    // Only this document's pieces were asked for, by id.
    expect(fetchDocsOnce).toHaveBeenCalledWith('u1', 'taxFileChunks', ['file1-0'])
    expect(await screen.findByText(/summary and 1 document\. 1 linked document was not found/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Year-end pack 2026' })).toBeEnabled()
  })

  it('says why when the vault is locked, and downloads nothing', async () => {
    lockSession()
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Year-end pack 2026' }))
    expect(await screen.findByText(/could not make the pack\. the tax vault is locked/i)).toBeInTheDocument()
    expect(downloadBlob).not.toHaveBeenCalled()
  })

  it('is off when there is nobody to pack', () => {
    cards = []
    show()
    expect(screen.getByRole('button', { name: 'Year-end pack 2026' })).toBeDisabled()
  })
})
