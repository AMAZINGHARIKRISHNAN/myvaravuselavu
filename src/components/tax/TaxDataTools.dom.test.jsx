// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { renderPage } from '../../test/harness'
import ToastContainer from '../layout/ToastContainer'

// Backup, restore and delete-all against a small in-memory database. Every
// name, date and number here is made up.

const { db, queueOps, fetchCollectionOnce, downloadBlob } = vi.hoisted(() => {
  const db = { cols: {}, fail: false }
  const apply = (o) => {
    const rows = db.cols[o.name] || []
    if (o.op === 'set') db.cols[o.name] = [...rows.filter((r) => r.id !== o.id), { id: o.id, ...o.data }]
    else if (o.op === 'delete') db.cols[o.name] = rows.filter((r) => r.id !== o.id)
    else db.cols[o.name] = rows.map((r) => (r.id === o.id ? { ...r, ...o.data } : r))
  }
  return {
    db,
    queueOps: vi.fn((_uid, ops) => {
      if (db.fail) return { ids: [], done: Promise.resolve({ ok: false, error: new Error('refused') }) }
      ops.forEach(apply)
      return { ids: ops.map((o) => o.id), done: Promise.resolve({ ok: true }) }
    }),
    fetchCollectionOnce: vi.fn(async (_uid, name) => db.cols[name] || []),
    downloadBlob: vi.fn(),
  }
})

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, app: {} }))
vi.mock('../../lib/firestore', () => ({ queueOps, fetchCollectionOnce }))
vi.mock('../../lib/tax/download', () => ({ downloadBlob }))
vi.mock('../../hooks/useCollection', () => ({ useCollection: (name) => ({ data: db.cols[name] || [], loading: false }) }))
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }))

const { default: TaxDataTools } = await import('./TaxDataTools')
const { createVault } = await import('../../lib/tax/vault')
const { isSessionOpen, lockSession, openSession } = await import('../../lib/tax/taxSession')
const { TAX_COLLECTIONS, personRecord } = await import('../../lib/tax/taxModel')
const { backupDocument } = await import('../../lib/tax/taxBackup')
const { fileSaveOps } = await import('../../lib/tax/files')

const ACCOUNT = '000987654321'
const SECRETS = [ACCOUNT, 'SAMP0001234', 'Test Holder', '1968-05-10', 'proof-scan.pdf']
const when = new Date('2026-06-01T03:00:00Z')

const textOf = (blob) =>
  new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.readAsText(blob)
  })

async function fill(passphrase = 'Mango-river-quiet-42') {
  const { meta, key } = await createVault(passphrase)
  const person = await personRecord(
    { nickname: 'Appa', relation: 'father', birth: '1968-05-10', docs: { relationship: 'file1' }, bank: { holder: 'Test Holder', bank: 'Sample Bank', ifsc: 'SAMP0001234', number: ACCOUNT } },
    key
  )
  const fileOps = await fileSaveOps({ fileId: 'file1', name: 'proof-scan.pdf', mime: 'application/pdf', bytes: new Uint8Array([1, 2, 3]), kind: 'relationship', personId: 'p1' }, key)
  const rows = (name) => fileOps.filter((o) => o.name === name).map((o) => ({ id: o.id, date: when, ...o.data }))
  return {
    key,
    cols: {
      taxVault: [{ id: 'main', date: when, ...meta }],
      taxPeople: [{ id: 'p1', date: when, ...person }],
      taxPlans: [{ id: 'pl1', date: when, personId: 'p1', year: 2026, on: '2026-07-01', amount: 100000 }],
      taxFiles: rows('taxFiles'),
      taxFileChunks: rows('taxFileChunks'),
      taxCertificates: [],
      taxDeadlines: [],
      transfers: [
        { id: 't1', date: when, amountSent: 200000, recipient: 'Parents', taxPersonId: 'p1', route: 'direct' },
        { id: 't2', date: when, amountSent: 5000, recipient: 'Friend' },
      ],
    },
  }
}

const show = () =>
  renderPage(
    <>
      <TaxDataTools />
      <ToastContainer />
    </>
  )

const upload = (text, name = 'tax-backup.json') =>
  fireEvent.change(screen.getByLabelText('Tax backup file'), { target: { files: [new File([text], name, { type: 'application/json' })] } })

let world
beforeEach(async () => {
  vi.clearAllMocks()
  world = await fill()
  db.cols = world.cols
  db.fail = false
  openSession(world.key)
}, 30000)
afterEach(() => lockSession())

describe('your tax data', () => {
  it('says what is encrypted and what is not', () => {
    show()
    const card = screen.getByRole('region', { name: 'Your tax data' })
    expect(within(card).getByText(/^Encrypted, here and in a backup/)).toBeInTheDocument()
    expect(within(card).getByText(/^Not encrypted/)).toBeInTheDocument()
    expect(within(card).getByText('Names you use and relations')).toBeInTheDocument()
    expect(within(card).getByText(/opens only with your vault passphrase/i)).toBeInTheDocument()
  })

  it('downloads a backup of every tax collection, still encrypted', async () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Download backup' }))
    await waitFor(() => expect(downloadBlob).toHaveBeenCalled())
    const [blob, filename] = downloadBlob.mock.calls[0]
    expect(filename).toMatch(/^tax-backup-\d{4}-\d{2}-\d{2}\.json$/)
    expect(blob.type).toBe('application/json')
    const text = await textOf(blob)
    const backup = JSON.parse(text)
    expect(backup).toMatchObject({ format: 'mvs-tax-backup', version: 1 })
    expect(Number.isNaN(new Date(backup.madeAt).getTime())).toBe(false)
    expect(Object.keys(backup.collections)).toEqual(TAX_COLLECTIONS)
    expect(backup.collections.taxVault[0]).toMatchObject({ id: 'main', v: 1, iterations: 600000 })
    expect(backup.collections.taxPeople[0]).toMatchObject({ id: 'p1', nickname: 'Appa', bankLast4: '4321' })
    expect(backup.collections.taxPeople[0].date).toEqual({ __date: when.getTime() })
    expect(backup.collections.taxFileChunks).toHaveLength(1)
    expect(backup.transferTax).toEqual([{ id: 't1', taxPersonId: 'p1', route: 'direct' }])
    for (const secret of [...SECRETS, 'Parents', 'amountSent']) expect(text.includes(secret), secret).toBe(false)
    expect(fetchCollectionOnce.mock.calls.map((c) => c[1]).sort()).toEqual([...TAX_COLLECTIONS].sort())
    expect(queueOps).not.toHaveBeenCalled()
    expect(await screen.findByText(/tax backup downloaded/i)).toBeInTheDocument()
    // Nothing was kept on the phone or logged.
    expect(JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage })).not.toContain('wrappedKey')
  })

  it('refuses a file that is not a tax backup, and writes nothing', async () => {
    show()
    upload(JSON.stringify({ app: 'myvaravuselavu', version: 1, collections: { expenses: [] } }))
    expect(await screen.findByRole('alert')).toHaveTextContent('This is not a tax backup file.')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    upload('{ not json')
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('This is not a tax backup file.'))

    const unsafe = backupDocument(Object.fromEntries(TAX_COLLECTIONS.map((n) => [n, db.cols[n]])))
    unsafe.collections.expenses = [{ id: 'e1', amount: 1 }]
    upload(JSON.stringify(unsafe))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/not tax data: expenses/))
    expect(queueOps).not.toHaveBeenCalled()
  })

  it('shows what a backup holds, warns that it overwrites, and restores only after a yes', async () => {
    const file = JSON.stringify(backupDocument(Object.fromEntries(TAX_COLLECTIONS.map((n) => [n, db.cols[n]])), { transfers: db.cols.transfers }))
    // Since the backup: a person renamed, a plan deleted, a tax link removed.
    db.cols.taxPeople = [{ ...db.cols.taxPeople[0], nickname: 'Changed' }]
    db.cols.taxPlans = []
    db.cols.transfers = [{ id: 't1', date: when, amountSent: 200000, recipient: 'Parents' }]
    show()
    upload(file)
    const sheet = await screen.findByRole('dialog', { name: 'Restore this backup?' })
    expect(within(sheet).getByText('Family members').nextSibling).toHaveTextContent('1')
    expect(within(sheet).getByText('Documents').nextSibling).toHaveTextContent('1')
    expect(within(sheet).getByText(/this overwrites/i)).toBeInTheDocument()
    expect(within(sheet).getByText(/vault and its passphrase stay/i)).toBeInTheDocument()
    expect(queueOps).not.toHaveBeenCalled()

    fireEvent.click(within(sheet).getByRole('button', { name: 'Restore and overwrite' }))
    await waitFor(() => expect(queueOps).toHaveBeenCalled())
    const [uid, ops, opts] = queueOps.mock.calls[0]
    expect(uid).toBe('u1')
    expect(opts).toEqual({ label: 'Tax data' })
    expect(ops.some((o) => o.name === 'taxVault')).toBe(false)
    expect(ops.filter((o) => o.op === 'update')).toHaveLength(1)
    expect(db.cols.taxPeople[0].nickname).toBe('Appa')
    expect(db.cols.taxPlans).toHaveLength(1)
    expect(db.cols.transfers[0]).toMatchObject({ amountSent: 200000, taxPersonId: 'p1', route: 'direct' })
    expect(await screen.findByText(/restored 5 records/i)).toBeInTheDocument()
    expect(isSessionOpen()).toBe(true)
  })

  it('will not mix in a backup from another vault', async () => {
    const other = await fill('Another-long-passphrase-77')
    const file = JSON.stringify(backupDocument(Object.fromEntries(TAX_COLLECTIONS.map((n) => [n, other.cols[n]]))))
    show()
    upload(file)
    const sheet = await screen.findByRole('dialog', { name: 'Restore this backup?' })
    expect(within(sheet).getByRole('alert')).toHaveTextContent(/cannot restore.*another vault/i)
    expect(within(sheet).queryByRole('button', { name: /restore/i })).not.toBeInTheDocument()
    expect(queueOps).not.toHaveBeenCalled()
  }, 30000)

  it('deletes everything only after DELETE is typed, then locks the vault', async () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Delete all tax data' }))
    const sheet = screen.getByRole('dialog', { name: 'Delete all tax data?' })
    const confirm = within(sheet).getByRole('button', { name: 'Delete everything' })
    expect(confirm).toBeDisabled()
    fireEvent.change(within(sheet).getByLabelText('Type DELETE to confirm'), { target: { value: 'delete' } })
    expect(confirm).toBeDisabled()
    fireEvent.submit(sheet)
    fireEvent.change(within(sheet).getByLabelText('Type DELETE to confirm'), { target: { value: 'DELETE ' } })
    expect(confirm).toBeDisabled()
    expect(queueOps).not.toHaveBeenCalled()
    expect(isSessionOpen()).toBe(true)

    fireEvent.change(within(sheet).getByLabelText('Type DELETE to confirm'), { target: { value: 'DELETE' } })
    expect(confirm).toBeEnabled()
    fireEvent.click(confirm)
    await waitFor(() => expect(isSessionOpen()).toBe(false))

    const [, ops, opts] = queueOps.mock.calls[0]
    expect(opts).toEqual({ label: 'Tax data' })
    expect(ops.at(-1)).toEqual({ op: 'delete', name: 'taxVault', id: 'main' })
    for (const name of TAX_COLLECTIONS) expect(db.cols[name]).toEqual([])
    // Transfers stay; only their tax links go.
    expect(db.cols.transfers).toHaveLength(2)
    expect(db.cols.transfers[0]).toMatchObject({ amountSent: 200000, recipient: 'Parents', taxPersonId: null, route: null })
    expect(ops.filter((o) => o.name === 'transfers').map((o) => o.id)).toEqual(['t1'])
    expect(await screen.findByText('Tax data deleted.')).toBeInTheDocument()
  })

  it('keeps the vault open and says so when the server refuses the delete', async () => {
    db.fail = true
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Delete all tax data' }))
    const sheet = screen.getByRole('dialog', { name: 'Delete all tax data?' })
    fireEvent.change(within(sheet).getByLabelText('Type DELETE to confirm'), { target: { value: 'DELETE' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Delete everything' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/some tax data may be left/i)
    expect(isSessionOpen()).toBe(true)
    expect(db.cols.taxVault).toHaveLength(1)
  })
})
