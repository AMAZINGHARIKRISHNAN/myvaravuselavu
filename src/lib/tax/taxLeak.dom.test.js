// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// Encryption check: a made-up account number, birth date, IFSC, holder name and
// certificate figure must never appear in plain text in
//   - what is written to Firestore (which is also what Firestore keeps in the
//     phone's offline cache),
//   - the outbox the app keeps in localStorage for waiting saves,
//   - a full-account backup file,
//   - anything logged to the console along the way.

const store = new Map()
const batches = []
const hold = { commit: false }

vi.mock('../firebase', () => ({ db: {} }))
vi.mock('firebase/firestore', () => {
  class Timestamp {
    constructor(seconds, nanoseconds) {
      this.seconds = seconds
      this.nanoseconds = nanoseconds
    }
    static now() {
      return new Timestamp(1_800_000_000, 0)
    }
    toMillis() {
      return this.seconds * 1000
    }
    toDate() {
      return new Date(this.toMillis())
    }
  }
  const childrenOf = (prefix) =>
    [...store].filter(([p]) => p.startsWith(`${prefix}/`) && p.split('/').length === prefix.split('/').length + 1)
  return {
    Timestamp,
    collection: (_db, ...path) => ({ __collection: path.join('/') }),
    doc: (...args) => {
      if (args.length === 1 && args[0]?.__collection) {
        const id = `auto-${store.size}-${batches.length}`
        return { id, path: `${args[0].__collection}/${id}` }
      }
      const [, ...path] = args
      return { id: path[path.length - 1], path: path.join('/') }
    },
    writeBatch: () => {
      const calls = []
      const batch = {
        calls,
        set: (ref, data) => calls.push({ ref, data }),
        update: (ref, data) => calls.push({ ref, data }),
        delete: (ref) => calls.push({ ref }),
        commit: () =>
          hold.commit
            ? new Promise(() => {})
            : Promise.resolve(calls.forEach((c) => (c.data ? store.set(c.ref.path, c.data) : store.delete(c.ref.path)))),
      }
      batches.push(batch)
      return batch
    },
    getDocs: async (ref) => ({ docs: childrenOf(ref.__collection).map(([p, data]) => ({ id: p.split('/').pop(), data: () => data })) }),
    getDoc: async () => ({ exists: () => false, data: () => undefined }),
    addDoc: vi.fn(),
    updateDoc: vi.fn(),
    deleteDoc: vi.fn(),
    setDoc: vi.fn(),
    onSnapshot: vi.fn(() => () => {}),
    query: vi.fn(),
    orderBy: vi.fn(),
    waitForPendingWrites: vi.fn(async () => {}),
    getDocFromServer: vi.fn(),
  }
})

const { queueOps } = await import('../firestore')
const { resetOutbox } = await import('../outbox')
const { buildBackup } = await import('../backup')
const { createVault } = await import('./vault')
const { certificateRecord, openPerson, personRecord, TAX_COLLECTIONS } = await import('./taxModel')
const { fileSaveOps, readFile } = await import('./files')
const { lockSession, openSession, sessionKey } = await import('./taxSession')

// Made-up secrets.
const ACCOUNT = '987654321012'
const IFSC = 'ABCD0123456'
const HOLDER = 'Testfather Kumar'
const BIRTH = '1961-04-02'
const GROSS = 4_321_987
const SECRETS = [ACCOUNT, IFSC, HOLDER, BIRTH, String(GROSS)]

let vault
const logged = []
beforeAll(async () => {
  vault = await createVault('made up vault pass 99')
}, 30_000)

beforeEach(() => {
  store.clear()
  batches.length = 0
  logged.length = 0
  hold.commit = false
  resetOutbox()
  for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
    vi.spyOn(console, level).mockImplementation((...args) => logged.push(args))
  }
})
afterEach(() => {
  vi.restoreAllMocks()
  lockSession()
})

const leaks = (text) => SECRETS.filter((s) => text.includes(s))

async function saveEverything() {
  openSession(vault.key)
  const key = sessionKey()
  const person = await personRecord(
    {
      relation: 'father',
      nickname: 'Appa',
      birth: BIRTH,
      bank: { holder: HOLDER, bank: 'Test Bank', branch: 'Main', ifsc: IFSC, number: ACCOUNT, type: 'savings', notes: '' },
    },
    key
  )
  const cert = await certificateRecord(2026, { gross: GROSS, incomeTax: 12_345 }, key)
  const receipt = new TextEncoder().encode(`Remittance to ${HOLDER}, account ${ACCOUNT}, IFSC ${IFSC}`)
  const fileOps = await fileSaveOps({ fileId: 'doc1', name: `${HOLDER} receipt.pdf`, mime: 'application/pdf', bytes: receipt, kind: 'receipt', personId: 'dad' }, key)
  const { done } = queueOps(
    'u1',
    [
      { op: 'set', name: 'taxVault', id: 'main', data: vault.meta },
      { op: 'set', name: 'taxPeople', id: 'dad', data: person },
      { op: 'set', name: 'taxCertificates', id: '2026', data: cert },
      ...fileOps,
    ],
    { label: 'Tax data' }
  )
  return { done }
}

describe('tax data at rest', { timeout: 30_000 }, () => {
  it('is written to Firestore sealed, in one batch', async () => {
    expect(await (await saveEverything()).done).toEqual({ ok: true })
    expect(batches).toHaveLength(1)
    const written = JSON.stringify(batches[0].calls.map((c) => c.data))
    expect(leaks(written)).toEqual([])
    const person = store.get('users/u1/taxPeople/dad')
    expect(person.bankLast4).toBe('1012')
    expect(person.bankName).toBe('Test Bank')
  })

  it('keeps the outbox in localStorage sealed', async () => {
    // The server never answers, so the save stays waiting in the outbox.
    hold.commit = true
    await saveEverything()
    const outbox = Object.keys(localStorage).map((k) => localStorage.getItem(k)).join('\n')
    expect(outbox).toContain('taxFileChunks')
    expect(leaks(outbox)).toEqual([])
  })

  it('backs up the tax collections sealed', async () => {
    await (await saveEverything()).done
    const backup = await buildBackup('u1')
    for (const name of TAX_COLLECTIONS) expect(backup.collections).toHaveProperty(name)
    expect(backup.collections.taxPeople).toHaveLength(1)
    expect(backup.collections.taxFileChunks).toHaveLength(1)
    expect(leaks(JSON.stringify(backup))).toEqual([])
  })

  it('logs nothing secret', async () => {
    await (await saveEverything()).done
    await buildBackup('u1')
    expect(leaks(JSON.stringify(logged))).toEqual([])
  })

  it('opens again with the key, so nothing was lost', async () => {
    await (await saveEverything()).done
    const key = vault.key
    const person = await openPerson(store.get('users/u1/taxPeople/dad'), key)
    expect(person.bank.number).toBe(ACCOUNT)
    expect(person.birth).toBe(BIRTH)
    const header = { id: 'doc1', ...store.get('users/u1/taxFiles/doc1') }
    const file = await readFile(header, [store.get('users/u1/taxFileChunks/doc1-0')], key)
    expect(new TextDecoder().decode(file.bytes)).toContain(ACCOUNT)
  })

  it('refuses to work once the vault is locked', () => {
    openSession(vault.key)
    lockSession()
    expect(() => sessionKey()).toThrow(/locked/)
  })
})
