// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'

// The quick-add link end to end: login round trip, prefill, and the rule that
// opening the link never saves anything by itself.

const { queueOps, toast, auth } = vi.hoisted(() => ({
  queueOps: vi.fn(),
  toast: vi.fn(),
  auth: { user: null },
}))
vi.mock('../lib/firestore', () => ({ queueOps }))
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: auth.user,
    loading: false,
    login: vi.fn(async () => {
      auth.user = { uid: 'u1' }
    }),
    resetPassword: vi.fn(),
  }),
}))
vi.mock('../context/ToastContext', () => ({ useToast: () => ({ toast }) }))
vi.mock('../hooks/useSettings', () => ({
  useSettings: () => ({ settings: { accounts: [{ label: 'Rakuten Debit', country: 'JP' }] }, loading: false }),
}))
vi.mock('../hooks/useCollection', () => ({ useCollection: () => ({ data: [], loading: false }) }))
vi.mock('../components/entry/ReceiptCapture', () => ({ default: () => null }))
vi.mock('../components/layout/BootSplash', () => ({ default: () => null }))
vi.mock('../components/layout/ThemeToggle', () => ({ default: () => null }))

const { default: QuickAddLink } = await import('./QuickAddLink')
const { default: Login } = await import('./Login')
const { default: RequireAuth } = await import('../components/layout/RequireAuth')

const app = (url) => (
  <MemoryRouter initialEntries={[url]}>
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/" element={<RequireAuth><p>Home page</p></RequireAuth>} />
      <Route path="/quick-add" element={<RequireAuth><QuickAddLink /></RequireAuth>} />
    </Routes>
  </MemoryRouter>
)

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  auth.user = { uid: 'u1' }
  queueOps.mockImplementation(() => ({ ids: ['e1'], done: new Promise(() => {}) }))
})

describe('opening a quick-add link', () => {
  it('opens the form filled in, and saves nothing until Save is tapped', () => {
    render(app('/quick-add?amount=500&note=lunch&category=Food&payment=Cash'))
    expect(screen.getByRole('button', { name: 'Save expense' })).toBeEnabled()
    expect(screen.getAllByText(/500/).length).toBeGreaterThan(0)
    expect(queueOps).not.toHaveBeenCalled()
  })

  it('never saves on reload, however many times the page loads', () => {
    const url = '/quick-add?amount=500&note=lunch&category=Food&payment=Cash'
    for (let i = 0; i < 3; i += 1) {
      const { unmount } = render(app(url))
      unmount()
    }
    expect(queueOps).not.toHaveBeenCalled()
  })

  it('saves once on one tap, through the instant save, and returns Home', async () => {
    render(app('/quick-add?amount=500&note=lunch&category=Food&payment=Cash'))
    fireEvent.click(screen.getByRole('button', { name: 'Save expense' }))
    expect(queueOps).toHaveBeenCalledTimes(1)
    expect(queueOps.mock.calls[0][1][0].data).toMatchObject({
      amount: 500,
      note: 'lunch',
      category: 'Food',
      paymentMethod: 'Cash',
    })
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('saved'))
    expect(await screen.findByText('Home page')).toBeInTheDocument()
  })

  it('refuses a bad amount with a message, and opens no form', () => {
    render(app('/quick-add?amount=-500&category=Food'))
    expect(screen.getByRole('alert')).toHaveTextContent(/not a positive number/)
    expect(screen.queryByRole('button', { name: 'Save expense' })).not.toBeInTheDocument()
    expect(queueOps).not.toHaveBeenCalled()
  })

  it('lets a refused link fall back to entering it by hand', () => {
    render(app('/quick-add?amount=abc'))
    fireEvent.click(screen.getByRole('button', { name: 'Enter it by hand' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(queueOps).not.toHaveBeenCalled()
  })

  it('explains an unknown category and still opens the form to pick one', () => {
    render(app('/quick-add?amount=500&category=Lunchy&payment=Cash'))
    expect(toast).toHaveBeenCalledWith(expect.stringMatching(/"Lunchy" is not one of your categories/))
    // No category yet, so Save waits for one to be picked.
    expect(screen.getByRole('button', { name: 'Save expense' })).toBeDisabled()
  })
})

describe('the quick log, for a link with no amount', () => {
  const press = (...keys) => keys.forEach((k) => fireEvent.click(screen.getByRole('button', { name: k })))
  const saveButton = () => screen.getByRole('button', { name: /^(Save|Enter|Pick)/ })

  it('opens one screen and saves nothing on load or reload', () => {
    for (let i = 0; i < 2; i += 1) {
      const { unmount } = render(app('/quick-add'))
      expect(screen.getByRole('heading', { name: 'Quick log' })).toBeInTheDocument()
      unmount()
    }
    expect(queueOps).not.toHaveBeenCalled()
  })

  it('says what is still missing instead of saving', () => {
    render(app('/quick-add'))
    expect(saveButton()).toHaveTextContent('Enter an amount')
    expect(saveButton()).toBeDisabled()
    press('5', '0', '0')
    expect(saveButton()).toHaveTextContent('Pick a category')
    expect(saveButton()).toBeDisabled()
  })

  it('logs with the amount, one category tap and Save, using the last card', async () => {
    localStorage.setItem('vs_last_payment', JSON.stringify({ paymentMethod: 'Rakuten Debit', country: 'JP' }))
    render(app('/quick-add'))
    press('5', '0', '0')
    fireEvent.click(screen.getByRole('button', { name: /Food/ }))
    expect(screen.getByRole('button', { name: 'Rakuten Debit' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(saveButton())

    expect(queueOps).toHaveBeenCalledTimes(1)
    const [op] = queueOps.mock.calls[0][1]
    expect(op).toMatchObject({ op: 'set', name: 'expenses' })
    expect(op.data).toMatchObject({ amount: 500, category: 'Food', paymentMethod: 'Rakuten Debit', country: 'JP' })
    expect(op.data.date).toBeInstanceOf(Date)
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('saved'))
    expect(await screen.findByText('Home page')).toBeInTheDocument()
  })

  it('saves once however many times Save is tapped', () => {
    render(app('/quick-add?payment=Cash&category=Food'))
    press('1', '2', '0', '0')
    const button = saveButton()
    fireEvent.click(button)
    fireEvent.click(button)
    expect(queueOps).toHaveBeenCalledTimes(1)
  })

  it('asks which currency cash was, and writes rupees when told', () => {
    render(app('/quick-add?payment=Cash&category=Food&note=chai'))
    press('5', '0')
    fireEvent.click(screen.getByRole('button', { name: /Rupees/ }))
    fireEvent.click(saveButton())
    expect(queueOps.mock.calls[0][1][0].data).toMatchObject({ amount: 50, country: 'IN', note: 'chai' })
  })

  it('writes yen for a card that can only be yen', () => {
    render(app('/quick-add?payment=Edenred&category=Food'))
    press('9', '0', '0')
    expect(screen.queryByRole('group', { name: 'Cash currency' })).not.toBeInTheDocument()
    fireEvent.click(saveButton())
    expect(queueOps.mock.calls[0][1][0].data).toMatchObject({ amount: 900, country: 'JP', paymentMethod: 'Edenred' })
  })
})

describe('a quick-add link while logged out', () => {
  it('goes to login, then back to the same link with its values', async () => {
    auth.user = null
    const { rerender } = render(app('/quick-add?amount=750&note=ramen&category=Food&payment=Cash'))
    expect(screen.getByPlaceholderText('Email')).toBeInTheDocument()

    fireEvent.change(screen.getByPlaceholderText('Email'), { target: { value: 'me@example.com' } })
    fireEvent.change(screen.getByPlaceholderText('Password'), { target: { value: 'secret' } })
    fireEvent.submit(screen.getByPlaceholderText('Email').closest('form'))

    await waitFor(() => expect(auth.user).not.toBeNull())
    rerender(app('/quick-add?amount=750&note=ramen&category=Food&payment=Cash'))
    expect(await screen.findByRole('button', { name: 'Save expense' })).toBeEnabled()
    expect(screen.getAllByText(/750/).length).toBeGreaterThan(0)
    expect(queueOps).not.toHaveBeenCalled()
  })
})
