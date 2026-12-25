// @vitest-environment jsdom
import { beforeEach, describe, it, expect, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const state = vi.hoisted(() => ({ records: {}, settings: {}, loading: false, error: null, queued: [], replies: [], listeners: new Set() }))

vi.mock('../hooks/useCollection', () => ({
  useCollection: (name) => ({ data: state.records[name] || [], loading: state.loading, error: state.error }),
}))
vi.mock('../hooks/useRecurring', () => ({ useRecurring: () => ({ data: [], loading: false }) }))
vi.mock('../hooks/useSettings', () => ({
  useSettings: () => ({ settings: state.settings, loading: false, save: state.save }),
}))
vi.mock('../hooks/useToday', () => ({ useToday: () => state.today }))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1' } }) }))
vi.mock('../lib/firestore', () => ({
  queueOps: (uid, ops, { label }) => {
    state.queued.push({ ops, label })
    return { ids: ops.map((o, i) => o.id ?? `new${i}`), done: Promise.resolve({ ok: true }) }
  },
}))
vi.mock('../lib/imageCompress', () => ({ compressImage: async () => 'data:image/jpeg;base64,AAAA' }))
vi.mock('../lib/ai', async (original) => {
  const real = await original()
  return {
    ...real,
    hasApiKey: () => true,
    rateCheck: () => ({ ok: true }),
    ask: async () => {
      const next = state.replies.shift()
      if (next instanceof Error) throw next
      return next
    },
  }
})

const { ToastProvider } = await import('../context/ToastContext')
const { default: ToastContainer } = await import('../components/layout/ToastContainer')
const { default: ImportScreenshots } = await import('./ImportScreenshots')

const page = () => render(
  <MemoryRouter><ToastProvider><ImportScreenshots /><ToastContainer /></ToastProvider></MemoryRouter>
)
const choose = async (n = 1) => {
  const files = Array.from({ length: n }, (_, i) => new File(['x'], `${i}.png`, { type: 'image/png' }))
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Screenshots'), { target: { files } })
  })
}
const mufg = (...lines) => ({ app: 'mufg', confidence: 1, lines })
const paypay = (...lines) => ({ app: 'paypay', confidence: 1, lines })

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('vs_ai_statements', 'on')
  Object.assign(state, {
    records: {}, loading: false, error: null, queued: [], replies: [],
    today: new Date(2026, 11, 20, 18), save: vi.fn(async () => {}),
    settings: { accounts: [{ id: 'a', label: 'MUFG', country: 'JP' }, { id: 'p', label: 'PayPay', country: 'JP' }] },
  })
})

describe('Import screenshots', () => {
  it('says where the pictures go before the first one is chosen', () => {
    localStorage.clear()
    page()
    expect(screen.getByText(/sent to Google’s Gemini/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'OK, choose pictures' }))
    expect(localStorage.getItem('vs_ai_statements')).toBe('on')
    expect(screen.queryByText(/sent to Google’s Gemini/)).not.toBeInTheDocument()
  })

  it('reads two apps, leaves out what is logged, and saves the rest in one tap', async () => {
    state.records.expenses = [{ id: 'e1', amount: 480, paymentMethod: 'PayPay', date: new Date(2026, 11, 18, 12), note: 'Coffee' }]
    state.replies = [
      mufg({ amount: 5000, date: '12-17', color: 'red', text: 'PayPay', type: 'charge' }, { amount: 2980, date: '12-16', color: 'red', text: 'Docomo', type: 'purchase' }),
      paypay({ amount: 480, date: '12-18', type: 'purchase', shop: 'Doutor' }, { amount: 5000, date: '12-17', type: 'charge', sign: '+' }),
    ]
    page()
    await choose(2)

    const bank = screen.getByRole('region', { name: 'MUFG' })
    expect(within(bank).getByText('To add (2)')).toBeInTheDocument()
    expect(within(bank).getByText(/Moved to PayPay/)).toBeInTheDocument()
    const wallet = screen.getByRole('region', { name: 'PayPay' })
    expect(within(wallet).getByText('Left out or already in the app (2)')).toBeInTheDocument()
    expect(within(wallet).getByText('Already in the app: Coffee')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Add 2 lines · ¥2,980 spent' }))
    expect(state.queued).toHaveLength(1)
    expect(state.queued[0].ops.map((o) => o.name)).toEqual(['accountEntries', 'accountEntries', 'expenses'])
    expect(screen.getByRole('button', { name: 'All done' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(state.queued[1].ops.map((o) => [o.op, o.name])).toEqual([
      ['delete', 'accountEntries'], ['delete', 'accountEntries'], ['delete', 'expenses'],
    ])
    expect(screen.getByRole('button', { name: /Add 2 lines/ })).toBeEnabled()
  })

  it('turns every red line round with one tap and remembers it', async () => {
    const reply = () => mufg({ amount: 4000, date: '12-17', color: 'red', text: 'TANAKA', type: 'transfer' }, { amount: 900, date: '12-16', color: 'black', text: 'SATO', type: 'transfer' })
    state.replies = [reply()]
    const { unmount } = page()
    await choose()
    expect(screen.getByRole('button', { name: /Add 2 lines · ¥4,000 spent/ })).toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('group', { name: 'What red means' })).getByRole('button', { name: 'Money in' }))
    expect(screen.getByRole('button', { name: /Add 2 lines · ¥900 spent/ })).toBeInTheDocument()

    unmount()
    state.replies = [reply()]
    page()
    await choose()
    expect(screen.getByRole('button', { name: /¥900 spent/ })).toBeInTheDocument()
  })

  it('lets a line be changed or left out before saving', async () => {
    state.replies = [paypay({ amount: 1500, date: '12-18', shop: 'Aeon', type: 'purchase' }, { amount: 300, date: '12-18', shop: 'Kiosk', type: 'purchase' })]
    page()
    await choose()
    fireEvent.click(screen.getByRole('checkbox', { name: /Kiosk/ }))
    fireEvent.click(screen.getByRole('button', { name: /Aeon/ }))
    fireEvent.click(screen.getByRole('button', { name: /Shopping/ }))
    fireEvent.change(screen.getByLabelText('Amount (¥)'), { target: { value: '1,250' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 line · ¥1,250 spent' }))
    expect(state.queued[0].ops[0].data).toMatchObject({ amount: 1250, category: 'Shopping', store: 'Aeon', paymentMethod: 'PayPay' })
  })

  it('offers to add PayPay when the Wallet does not have it', async () => {
    state.settings = { accounts: [{ id: 'a', label: 'MUFG', country: 'JP' }] }
    state.replies = [paypay({ amount: 1500, date: '12-18', shop: 'Aeon', type: 'purchase' })]
    page()
    await choose()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Add PayPay' })))
    expect(state.save.mock.calls[0][0].accounts.map((a) => a.label)).toEqual(['MUFG', 'PayPay'])
  })

  it('keeps the pictures that worked and offers the failed one again', async () => {
    state.replies = [paypay({ amount: 1500, date: '12-18', shop: 'Aeon', type: 'purchase' }), new Error('ai: network request failed')]
    page()
    await choose(2)
    expect(screen.getByText(/1 picture could not be read/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Add 1 line/ })).toBeEnabled()
    state.replies = [paypay({ amount: 700, date: '12-17', shop: 'Kiosk', type: 'purchase' })]
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Try it again' })))
    await waitFor(() => expect(screen.getByRole('button', { name: /Add 2 lines/ })).toBeEnabled())
  })

  it('checks the balance, and sets it from the picture once everything is added', async () => {
    state.settings.accounts[0] = { ...state.settings.accounts[0], openingBalance: 100000, openingBalanceAt: new Date(2026, 11, 1).toISOString() }
    state.replies = [{ ...mufg({ amount: 2980, date: '12-16', color: 'red', text: 'Docomo', type: 'purchase' }), balance: 96000 }]
    page()
    await choose()
    expect(screen.getByText(/Balance differs by ¥1,020/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Use / })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('checkbox', { name: /Docomo/ })) // nothing left to add
    fireEvent.click(screen.getByRole('button', { name: 'Use ¥96,000' }))
    const [op] = state.queued[0].ops
    expect(op).toMatchObject({ op: 'update', name: 'profile', id: 'settings' })
    expect(op.data.accounts[0]).toMatchObject({ label: 'MUFG', openingBalance: 96000 })
    expect(op.data.accounts[1]).toEqual(state.settings.accounts[1])

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(state.queued[1].ops[0].data.accounts).toEqual(state.settings.accounts)
  })

  it('reads an Indian bank in rupees, apart from the yen', async () => {
    state.settings.accounts.push({ id: 'i', label: 'SBI India', country: 'IN', openingBalance: 5000, openingBalanceAt: new Date(2026, 11, 1).toISOString() })
    state.replies = [
      { app: 'inbank', currency: 'INR', confidence: 1, lines: [{ amount: 350.5, date: '12-18', shop: 'Swiggy', sign: '-', type: 'purchase', balance: 4649.5 }] },
      paypay({ amount: 480, date: '12-18', type: 'purchase', shop: 'Doutor' }),
    ]
    page()
    await choose(2)
    const bank = screen.getByRole('region', { name: 'Indian bank' })
    expect(within(bank).getByLabelText('Account for Indian bank')).toHaveValue('SBI India')
    expect(within(bank).getByText(/Balance matches the picture once these are added: ₹4,649.50/)).toBeInTheDocument()

    fireEvent.click(within(bank).getByRole('button', { name: /Swiggy/ }))
    fireEvent.change(screen.getByLabelText('Amount (₹)'), { target: { value: '351.755' } })
    expect(screen.getByRole('button', { name: 'Add 2 lines · ¥480 + ₹351.75 spent' })).toBeEnabled()
    fireEvent.click(within(bank).getByRole('checkbox', { name: /Swiggy/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 line · ¥480 spent' }))
    expect(state.queued[0].ops).toHaveLength(1)
  })

  it('remembers the account chosen for an app', async () => {
    const reply = () => ({ app: 'other', confidence: 1, lines: [{ amount: 900, date: '12-16', text: 'SATO', type: 'purchase' }] })
    state.replies = [reply()]
    const { unmount } = page()
    await choose()
    fireEvent.change(screen.getByLabelText('Account for Other app'), { target: { value: 'MUFG' } })
    unmount()
    state.replies = [reply()]
    page()
    await choose()
    expect(screen.getByLabelText('Account for Other app')).toHaveValue('MUFG')
  })

  it('says it is Google that is busy, not the picture', async () => {
    state.replies = [new Error('ai: This model is currently experiencing high demand. Please try again later.')]
    page()
    await choose()
    expect(screen.getByText(/Google is busy right now/)).toBeInTheDocument()
  })

  it('offers nothing while the records cannot be loaded', async () => {
    state.error = new Error('denied')
    state.replies = [paypay({ amount: 1500, date: '12-18', shop: 'Aeon', type: 'purchase' })]
    page()
    await choose()
    expect(screen.getByText(/doubles cannot be checked/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Add 1 line/ })).not.toBeInTheDocument()
  })
})

describe('PayPay points and money back', () => {
  it('keeps points apart from yen and checks them against the picture', async () => {
    state.records.storePoints = [{ id: 's', store: 'PayPay', amount: 200, date: new Date(2026, 11, 2) }]
    state.replies = [{
      app: 'paypay', confidence: 1, points: 165,
      lines: [
        { amount: '+15pt', date: '12-18', type: 'points', text: 'ポイント付与' },
        { amount: 800, date: '12-18', shop: 'Lawson', type: 'purchase' },
      ],
    }]
    page()
    await choose()
    const wallet = screen.getByRole('region', { name: 'PayPay' })
    expect(within(wallet).getByText('+15 pt')).toBeInTheDocument()
    expect(within(wallet).getByText(/PayPay Points differ by 50 pt/)).toBeInTheDocument()

    // 50 of the 800 were points: the yen part is what was spent.
    fireEvent.click(screen.getByRole('button', { name: /Lawson/ }))
    fireEvent.change(screen.getByLabelText('Paid with PayPay Points (pt)'), { target: { value: '50' } })
    expect(within(wallet).getByText(/PayPay Points match the picture once these are added: 165 pt/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Add 2 lines · ¥750 spent' }))
    expect(state.queued[0].ops.map((o) => [o.name, o.data.amount])).toEqual([['storePoints', 15], ['storePoints', -50], ['expenses', 750]])
  })

  it('changes a saved bike share payment from its money back, and Undo puts it back', async () => {
    state.records.expenses = [{ id: 'e1', amount: 300, paymentMethod: 'PayPay', store: 'HELLO CYCLING', category: 'Transport', date: new Date(2026, 11, 17, 12), country: 'JP' }]
    state.replies = [paypay(
      { amount: 170, date: '12-19', shop: 'HELLO CYCLING', type: 'refund' },
      { amount: 300, date: '12-17', shop: 'HELLO CYCLING', type: 'purchase' },
    )]
    page()
    await choose()
    expect(screen.getByText(/Tick it to make that payment ¥130/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('checkbox', { name: /HELLO CYCLING, ¥170/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 line' }))
    expect(state.queued[0].ops).toEqual([{ op: 'update', name: 'expenses', id: 'e1', data: { amount: 130 } }])

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(state.queued[1].ops).toEqual([{ op: 'update', name: 'expenses', id: 'e1', data: { amount: 300 } }])
    expect(state.save).not.toHaveBeenCalled()
  })
})

describe('opened from an account', () => {
  const pageFor = (importFor, files) => render(
    <MemoryRouter initialEntries={[{ pathname: '/import', state: { importFor, files } }]}>
      <ToastProvider><ImportScreenshots /><ToastContainer /></ToastProvider>
    </MemoryRouter>
  )

  it('reads the pictures chosen on the account straight away, and says what was saved', async () => {
    state.replies = [
      { app: 'paypay', confidence: 1, lines: [
        { amount: 380, date: '12-19', shop: '7-Eleven', type: 'purchase' },
        { amount: 3000, date: '12-18', type: 'charge', sign: '+', text: 'チャージ 三菱UFJ銀行' },
      ] },
      { app: 'other', confidence: 0, lines: [] },
      { app: 'paypay', confidence: 1, lines: [{ amount: 'see details', text: 'Lawson' }] },
    ]
    const files = [1, 2, 3].map((i) => new File(['x'], `${i}.png`, { type: 'image/png' }))
    await act(async () => {
      pageFor('PayPay', files)
    })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add 2 lines · ¥380 spent' })).toBeInTheDocument())
    expect(screen.getByText(/Picture 3: lines were found, but no amount on them could be read/)).toBeInTheDocument()
    expect(screen.getByText(/Picture 2: no transaction list was found/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Add 2 lines · ¥380 spent' }))
    const savedCard = screen.getByRole('region', { name: 'Saved' })
    expect(savedCard.textContent).toContain('PayPay: 2 lines · −¥380 · +¥3,000')
    expect(savedCard.textContent).toContain('MUFG −¥3,000 (your own money moved)')
    expect(within(savedCard).getByRole('link', { name: 'See in History' })).toBeInTheDocument()
    expect(within(savedCard).getByRole('link', { name: 'PayPay alone, with its tally' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(screen.queryByRole('region', { name: 'Saved' })).not.toBeInTheDocument()
  })

  it('puts a picture it cannot place on that account, and reads a PDF', async () => {
    state.replies = [{ app: 'other', confidence: 1, lines: [{ amount: 900, date: '12-18', shop: 'Lawson', type: 'purchase' }] }]
    pageFor('PayPay')
    expect(screen.getByRole('heading', { name: 'Upload PayPay history' })).toBeInTheDocument()
    expect(screen.getByLabelText('Screenshots')).toHaveAttribute('accept', 'image/*,application/pdf')
    const pdf = new File(['%PDF-1.4'], 'statement.pdf', { type: 'application/pdf' })
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Screenshots'), { target: { files: [pdf] } })
    })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add 1 line · ¥900 spent' })).toBeInTheDocument())
    const group = screen.getByRole('region', { name: 'Other app' })
    expect(within(group).getByRole('combobox')).toHaveValue('PayPay')
    // Not remembered for next time: it was this visit's account.
    expect(localStorage.getItem('vs_import_choices')).toBeNull()
  })

  it('leaves a picture that plainly belongs to another app with that app', async () => {
    state.replies = [mufg({ amount: 2980, date: '12-16', sign: '-', text: 'Docomo', type: 'purchase' })]
    pageFor('PayPay')
    await choose()
    expect(within(screen.getByRole('region', { name: 'MUFG' })).getByRole('combobox')).toHaveValue('MUFG')
  })

  it('says a PDF is too big instead of sending it', async () => {
    pageFor('PayPay')
    const big = new File(['x'], 'big.pdf', { type: 'application/pdf' })
    Object.defineProperty(big, 'size', { value: 7_000_000 })
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Screenshots'), { target: { files: [big] } })
    })
    expect(screen.getByText(/That PDF is too big/)).toBeInTheDocument()
  })
})

describe('a House bill paid with PayPay', () => {
  it('shows the payment as that bill and moves the bill to PayPay, once', async () => {
    // Made up: a gas bill uploaded on House, logged as paid from MUFG.
    state.records.expenses = [{
      id: 'g1', amount: 4200, category: 'Bills', store: 'Sample Gas', paymentMethod: 'MUFG', country: 'JP', date: new Date(2026, 11, 15, 12),
      utility: { kind: 'gas', from: '2026-10-10', to: '2026-11-09', dueDate: '2026-12-10', period: '2026-11' },
    }]
    state.replies = [paypay({ amount: '4,200 yen', date: '2026/12/11', time: '18:10', shop: 'Sample Housing', type: 'purchase', color: 'black' })]
    page()
    await choose()
    expect(screen.getAllByText(/Gas bill/).length).toBeGreaterThan(0)
    expect(screen.getByText(/Your gas bill \(10 Oct – 9 Nov\)\. Marked paid with PayPay on 11 Dec, not added again\./)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^Add 1 line/ }))
    expect(state.queued).toHaveLength(1)
    expect(state.queued[0].ops).toEqual([
      { op: 'update', name: 'expenses', id: 'g1', data: { paymentMethod: 'PayPay', date: new Date(2026, 11, 11, 18, 10) } },
    ])
    expect(screen.getByRole('region', { name: 'Saved' }).textContent).toContain('PayPay: 1 line · −¥4,200')
  })
})
