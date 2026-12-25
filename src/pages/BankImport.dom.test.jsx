// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { fireEvent, screen, within } from '@testing-library/react'
import { renderPage } from '../test/harness'
import { sjisBytes } from '../test/sjis'
import { SAMPLE, bankCsv } from '../lib/bank/bankFixture'

// The bank file review screen in Preview only mode. Made-up rows throughout.

const { queueOps, commitOps, state } = vi.hoisted(() => ({ queueOps: vi.fn(), commitOps: vi.fn(), state: { cols: {} } }))
vi.mock('../lib/firebase', () => ({ db: {}, auth: {}, app: {} }))
vi.mock('../lib/firestore', () => ({ queueOps, commitOps }))
vi.mock('../hooks/useCollection', () => {
  const EMPTY = []
  return { useCollection: (name) => ({ data: state.cols[name] ?? EMPTY, loading: false }) }
})
const ACCOUNTS = [
  { id: 'a1', label: 'MUFJ', country: 'JP', openingBalance: 0, openingBalanceAt: new Date(2026, 5, 30) },
  { id: 'a2', label: 'ICICI', country: 'IN', openingBalance: 0 },
]
const SETTINGS = { accounts: ACCOUNTS, bankAliases: { ホシゾラマート: 'Hoshizora Mart' } }
vi.mock('../hooks/useSettings', () => ({ useSettings: () => ({ settings: SETTINGS, loading: false, save: vi.fn() }) }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }))

const { default: BankImport } = await import('./BankImport')

const upload = (bytes) => {
  const { container } = renderPage(<BankImport />, { route: '/bank-import' })
  const file = new File([bytes], 'made-up.csv', { type: 'text/csv' })
  if (!file.arrayBuffer) file.arrayBuffer = async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  fireEvent.change(container.querySelector('input[type="file"]'), { target: { files: [file] } })
}
const stat = (name) => within(screen.getByLabelText('Summary')).getByText(name).nextSibling.textContent

beforeEach(() => {
  vi.clearAllMocks()
  state.cols = {
    expenses: [{ id: 'e1', date: new Date(2026, 6, 3, 12), amount: 1200, store: 'Hoshizora Mart', category: 'Food', paymentMethod: 'MUFJ', country: 'JP', note: '' }],
  }
})

describe('bank file preview', () => {
  it('reads a Shift-JIS file on the device and shows the counts, saving nothing', async () => {
    upload(sjisBytes(bankCsv(SAMPLE)))
    expect(await screen.findByText(/Shift-JIS · 17 rows · 2026-07-01 to 2026-07-31/)).toBeInTheDocument()
    expect(stat('Rows')).toBe('17')
    // One logged purchase, two identical bank rows: neither is merged without you.
    expect(stat('Sure matches')).toBe('0')
    expect(stat('Need your answer')).toBe('5')
    expect(stat('New')).toBe('11')
    expect(stat('Only in app')).toBe('0')
    expect(screen.getByRole('button', { name: 'Save import' })).toBeDisabled()
    expect(queueOps).not.toHaveBeenCalled()
    expect(commitOps).not.toHaveBeenCalled()
  })

  it('has no way to write: the page imports nothing that saves', () => {
    const source = readFileSync('src/pages/BankImport.jsx', 'utf8')
    expect(source).not.toMatch(/firestore|queueOps|commitOps|useQueuedSave|localStorage|fetch\(/)
    expect(source).toMatch(/const SAVING_ENABLED = false/)
  })

  it('shows the original bank text beside your alias, and asks instead of guessing', async () => {
    upload(sjisBytes(bankCsv(SAMPLE)))
    const cards = await screen.findAllByRole('article', { name: /2026-07-03 Hoshizora Mart −¥1,200/ })
    expect(cards).toHaveLength(2)
    expect(cards[0]).toHaveTextContent('Bank text: デビット１')
    expect(cards[0]).toHaveTextContent('ﾎｼｿﾞﾗﾏｰﾄ')
    expect(within(cards[0]).getByText('Another bank row could match the same entry.')).toBeInTheDocument()
    expect(within(cards[0]).getByText('Waiting for your answer.')).toBeInTheDocument()

    fireEvent.click(within(cards[0]).getByRole('button', { name: 'Merge' }))
    expect(within(cards[0]).queryByText('Waiting for your answer.')).not.toBeInTheDocument()
    expect(screen.getAllByText(/4 rows still need your answer/).length).toBeGreaterThan(0)
    expect(queueOps).not.toHaveBeenCalled()
  })

  it('says it would match the bank once every row has an answer', async () => {
    upload(sjisBytes(bankCsv(SAMPLE)))
    await screen.findByText(/Would differ from your bank by/)
    const cards = screen.getAllByRole('article')
    fireEvent.click(within(cards[0]).getByRole('button', { name: 'Merge' }))
    fireEvent.click(within(cards[1]).getByRole('button', { name: 'Add new' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add as income' }))
    fireEvent.click(screen.getByRole('button', { name: 'Shared cost' }))
    fireEvent.click(screen.getByRole('button', { name: 'Spending' }))
    expect(screen.getByText('Would match your bank')).toBeInTheDocument()
    expect(screen.getByText(/Preview only: saving is switched off/)).toBeInTheDocument()
    expect(queueOps).not.toHaveBeenCalled()
  })

  it('stops on a row that does not add up and shows that row', async () => {
    upload(new TextEncoder().encode(bankCsv(SAMPLE).replace('"127,600"', '"127,700"')))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Nothing was imported')
    expect(alert).toHaveTextContent(/Row 6 does not add up/)
    expect(screen.queryByLabelText('Summary')).not.toBeInTheDocument()
  })
})
