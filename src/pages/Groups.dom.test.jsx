// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, fireEvent, within } from '@testing-library/react'
import { Routes, Route, useLocation } from 'react-router-dom'
import { renderPage, SETTINGS } from '../test/harness'

// The Groups page against an in-memory account: what the payment pills start
// on, that the open group lives in the URL, and that an edit to an entry and
// its Dashboard mirror is one outbox commit.

const batches = vi.fn()
let data = {}

vi.mock('../lib/firebase', () => ({ db: {}, auth: {}, app: {} }))
vi.mock('../lib/firestore', () => ({
  queueOps: (_uid, ops, opts) => {
    batches(ops, opts)
    return { ids: ops.map((_, i) => `new${i}`), done: Promise.resolve({ ok: true }) }
  },
}))
vi.mock('../hooks/useCollection', () => ({
  useCollection: (name) => ({ data: data[name] || [], loading: false, error: null }),
}))
vi.mock('../hooks/useSettings', () => ({
  useSettings: () => ({ settings: SETTINGS, save: vi.fn(), loading: false }),
}))
vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u1' } }),
}))

const { default: Groups } = await import('./Groups')

const GROUP = { id: 'g1', name: 'Kitakyushu', country: 'JP', members: ['Amazing', 'Bob'], owner: 'Amazing' }

function Where() {
  const { search } = useLocation()
  return <output data-testid="search">{search}</output>
}

function renderGroups(route = '/groups') {
  return renderPage(
    <Routes>
      <Route
        path="/groups"
        element={
          <>
            <Groups />
            <Where />
          </>
        }
      />
    </Routes>,
    { route }
  )
}

beforeEach(() => {
  batches.mockClear()
  localStorage.clear()
  data = { groups: [GROUP], groupExpenses: [], expenses: [] }
})

describe('the open group lives in the URL', () => {
  it('a link with ?group opens that group, and back returns to the list', () => {
    renderGroups('/groups?group=g1')
    expect(screen.getByRole('heading', { name: 'Kitakyushu' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Groups' }))
    expect(screen.getByTestId('search').textContent).toBe('')
    expect(screen.getByRole('heading', { name: 'Shared groups' })).toBeTruthy()
  })

  it('opening a group from the list puts it in the URL', () => {
    renderGroups()
    fireEvent.click(screen.getByRole('button', { name: /Kitakyushu/ }))
    expect(screen.getByTestId('search').textContent).toBe('?group=g1')
    expect(screen.getByRole('heading', { name: 'Kitakyushu' })).toBeTruthy()
    // Back steps through history to the list rather than leaving the page.
    fireEvent.click(screen.getByRole('button', { name: 'Groups' }))
    expect(screen.getByRole('heading', { name: 'Shared groups' })).toBeTruthy()
  })
})

describe('the payment method a shared expense starts on', () => {
  const openSheet = () => {
    renderGroups('/groups?group=g1')
    fireEvent.click(screen.getByRole('button', { name: 'Add shared expense' }))
    return screen.getByRole('button', { name: 'Save expense' }).closest('form')
  }

  it('does not start a yen group on a rupee method used last', () => {
    localStorage.setItem('vs_last_payment', JSON.stringify({ paymentMethod: 'UPI', country: 'IN' }))
    const form = openSheet()
    expect(within(form).queryByRole('button', { name: 'UPI' })).toBeNull()
    expect(within(form).queryAllByRole('button', { pressed: true })).toHaveLength(0)
    fireEvent.change(within(form).getByPlaceholderText(/Groceries/), { target: { value: 'Rice' } })
    fireEvent.change(within(form).getByLabelText('Amount'), { target: { value: '1000' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Save expense' }))
    expect(screen.getByText('How did you pay? Pick a payment method.')).toBeTruthy()
    expect(batches).not.toHaveBeenCalled()
  })

  it('shows the last yen method as selected and saves with it', () => {
    localStorage.setItem('vs_last_payment', JSON.stringify({ paymentMethod: 'MUFJ', country: 'JP' }))
    const form = openSheet()
    expect(within(form).getByRole('button', { name: 'MUFJ' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.change(within(form).getByPlaceholderText(/Groceries/), { target: { value: 'Rice' } })
    fireEvent.change(within(form).getByLabelText('Amount'), { target: { value: '1000' } })
    const save = within(form).getByRole('button', { name: 'Save expense' })
    fireEvent.click(save)
    fireEvent.click(save) // a double tap logs it once
    expect(batches).toHaveBeenCalledTimes(1)
    const [ops] = batches.mock.calls[0]
    expect(ops.map((o) => o.name)).toEqual(['groupExpenses', 'expenses'])
    expect(ops[1].data(['e1', 'x1']).paymentMethod).toBe('MUFJ')
  })
})

describe('editing an entry', () => {
  it('changes the entry and its Dashboard mirror in one commit', () => {
    data.groupExpenses = [
      { id: 'e1', groupId: 'g1', type: 'expense', item: 'Rice', amount: 1000, paidBy: 'Amazing', paymentMethod: 'MUFJ', expenseId: 'x1', date: new Date(2026, 11, 10, 12) },
    ]
    data.expenses = [{ id: 'x1', amount: 1000 }]
    renderGroups('/groups?group=g1')
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0])
    const form = screen.getByRole('button', { name: 'Save expense' }).closest('form')
    fireEvent.change(within(form).getByLabelText('Amount'), { target: { value: '1200' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Save expense' }))
    expect(batches).toHaveBeenCalledTimes(1)
    const [ops] = batches.mock.calls[0]
    expect(ops).toEqual([
      expect.objectContaining({ op: 'update', name: 'groupExpenses', id: 'e1' }),
      expect.objectContaining({ op: 'update', name: 'expenses', id: 'x1', data: expect.objectContaining({ amount: 1200 }) }),
    ])
  })
})

describe('a roommate who moves in later', () => {
  it('does not share what was bought before their move-in date', () => {
    data.groups = [{ ...GROUP, members: ['Amazing', 'Bob', 'Cara'], joinedOn: { Cara: '2026-12-01' } }]
    data.groupExpenses = [
      { id: 'e1', groupId: 'g1', type: 'expense', item: 'Rice', amount: 900, paidBy: 'Amazing', date: new Date(2026, 10, 10, 12) },
    ]
    renderGroups('/groups?group=g1')
    // Split two ways, not three: Cara owes nothing and Bob owes half.
    const card = (name) => screen.getByText(`${name} spent`).closest('button').textContent
    expect(card('Bob')).toMatch(/owes ¥450/)
    expect(card('Cara')).toContain('settled ✓')
  })

  it('records the move-in date when a member is added to an existing group', () => {
    renderGroups('/groups?group=g1')
    fireEvent.click(screen.getByRole('button', { name: 'Edit group' }))
    fireEvent.click(screen.getByRole('button', { name: /Add member/ }))
    fireEvent.change(screen.getByLabelText('Member 3'), { target: { value: 'Cara' } })
    fireEvent.change(screen.getByLabelText('Cara moved in on'), { target: { value: '2026-12-15' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(batches).toHaveBeenCalledTimes(1)
    const [ops] = batches.mock.calls[0]
    expect(ops[0]).toMatchObject({
      op: 'update',
      name: 'groups',
      id: 'g1',
      data: { members: ['Amazing', 'Bob', 'Cara'], joinedOn: { Cara: '2026-12-15' } },
    })
  })
})
