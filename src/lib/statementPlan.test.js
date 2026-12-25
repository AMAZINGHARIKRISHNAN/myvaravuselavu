import { describe, it, expect } from 'vitest'
import { decideDirections, importPlaces, guessPlace, kindsFor, lineOps, momentOf, planImport, saveBatches } from './statementPlan'
import { cleanReading } from './statementRead'
import { buildHistory } from './wallet'

const today = new Date(2026, 11, 20, 18)
const accounts = [
  { id: 'a', label: 'MUFG', country: 'JP' },
  { id: 'p', label: 'PayPay', country: 'JP' },
  { id: 'i', label: 'SBI India', country: 'IN' },
]
const settings = { accounts }
const day = (d, h = 12) => new Date(2026, 11, d, h)

let n = 0
const picture = (app, lines) => ({ id: `pic${n++}`, ...cleanReading({ app, confidence: 1, lines }, { today }) })
const plan = (pictures, extra = {}) => planImport({ pictures, settings, today, ...extra })
const only = (groups) => groups[0].lines[0]
const save = (groups, extra) => saveBatches(groups, { accounts, now: today, ...extra }).flatMap((b) => b.ops)


describe('which way the money went', () => {
  const dirs = (lines, opts) => decideDirections([cleanReading({ app: 'mufg', lines }, { today }).lines], opts)[0]

  it('believes the running balance above everything else', () => {
    const found = dirs([
      { amount: 1200, balance: 98800, color: 'red', date: '12-18' },
      { amount: 50000, balance: 100000, color: 'black', date: '12-17' },
      { amount: 800, balance: 50000, color: 'red', date: '12-16' },
    ])
    expect(found.slice(0, 2).map((f) => [f.dir, f.by])).toEqual([['out', 'balance'], ['in', 'balance']])
    // The last line has nothing below it, so it follows the colour just learned.
    expect(found[2]).toMatchObject({ dir: 'out', by: 'colour' })
  })

  it('reads a history that runs oldest first', () => {
    const found = dirs([
      { amount: 800, balance: 50000, date: '12-16' },
      { amount: 50000, balance: 100000, date: '12-17' },
      { amount: 1200, balance: 98800, date: '12-18' },
    ])
    expect(found.map((f) => f.dir).slice(1)).toEqual(['in', 'out'])
  })

  it('learns what red means from a line it is sure about', () => {
    const red = (type) => ({ amount: 100, color: 'red', type })
    const black = (type) => ({ amount: 100, color: 'black', type })
    // Here the salary is red, so red is money in.
    expect(dirs([red('salary'), red('transfer'), black('transfer')]).map((f) => f.dir)).toEqual(['in', 'in', 'out'])
    // And here the fee is.
    expect(dirs([red('fee'), red('transfer'), black('transfer')]).map((f) => f.dir)).toEqual(['out', 'out', 'in'])
  })

  it('learns across all the pictures of one app', () => {
    const read = (lines) => cleanReading({ app: 'mufg', lines }, { today }).lines
    const found = decideDirections([
      read([{ amount: 5, color: 'red', type: 'salary' }]),
      read([{ amount: 5, color: 'red', type: 'transfer' }, { amount: 5, color: 'black', type: 'transfer' }]),
    ])
    expect(found[1].map((f) => f.dir)).toEqual(['in', 'out'])
  })

  it('takes red as out when nothing says otherwise, and can be told', () => {
    const lines = [{ amount: 100, color: 'red', type: 'transfer' }, { amount: 100, color: 'black', type: 'transfer' }]
    expect(dirs(lines).map((f) => f.dir)).toEqual(['out', 'in'])
    expect(dirs(lines, { redMeans: 'in' }).map((f) => f.dir)).toEqual(['in', 'out'])
  })

  it('does not let one colour for everything decide anything', () => {
    expect(dirs([{ amount: 100, color: 'black', type: 'salary' }, { amount: 100, color: 'black', type: 'transfer' }])[1])
      .toMatchObject({ dir: 'out', by: 'guess' })
  })

  it('flags an amount that does not fit the balance beside it', () => {
    const found = dirs([
      { amount: 1200, balance: 98800 },
      { amount: 700, balance: 100000 }, // the balance moved by 900
      { amount: 500, balance: 100900 },
      { amount: 100, balance: 101400 },
    ])
    expect(found.map((f) => f.misfit)).toEqual([false, true, false, false])
  })
})

describe('which account it belongs to', () => {
  it('finds each app among your own places', () => {
    const places = importPlaces(accounts)
    expect(guessPlace('mufg', places).label).toBe('MUFG')
    expect(guessPlace('pasmo', places).label).toBe('Pasmo')
    expect(guessPlace('paypay', places).label).toBe('PayPay')
    expect(guessPlace('other', places)).toBeNull()
    expect(places.map((p) => p.label)).not.toContain('SBI India')
  })

  it('uses the only bank account when it has another name, and asks when there are two', () => {
    const one = importPlaces([{ label: 'Salary account' }, { label: 'PayPay' }])
    expect(guessPlace('mufg', one).label).toBe('Salary account')
    expect(guessPlace('mufg', importPlaces([{ label: 'One' }, { label: 'Two' }]))).toBeNull()
  })

  it('blocks saving until an account is chosen', () => {
    const groups = planImport({ pictures: [picture('paypay', [{ amount: 500, date: '12-18', type: 'purchase' }])], settings: {}, today })
    expect(only(groups).problem).toMatch(/account/)
    expect(save(groups)).toEqual([])
  })
})

describe('what is already in the app', () => {
  const coffee = { amount: 480, date: '12-18', type: 'purchase', shop: 'Doutor' }

  it('leaves out a line that was logged by hand', () => {
    const data = { expenses: [{ id: 'e1', amount: 480, paymentMethod: 'PayPay', date: day(18), country: 'JP', note: 'Coffee' }] }
    expect(only(plan([picture('paypay', [coffee])], { data }))).toMatchObject({
      status: 'logged', pick: false, reason: 'Already in the app: Coffee',
    })
  })

  it('does not count the same purchase on another card', () => {
    const data = { expenses: [{ id: 'e1', amount: 480, paymentMethod: 'Pasmo', date: day(18) }] }
    expect(only(plan([picture('paypay', [coffee])], { data }))).toMatchObject({ status: 'new', pick: true })
  })

  it('lets each record explain only one line', () => {
    const fare = { amount: 210, date: '12-18', type: 'ride' }
    const data = { expenses: [1, 2].map((i) => ({ id: `e${i}`, amount: 210, paymentMethod: 'Pasmo', date: day(18) })) }
    const [group] = plan([picture('pasmo', [fare, fare, fare])], { data })
    expect(group.lines.map((l) => l.status)).toEqual(['logged', 'logged', 'new'])
  })

  it('asks about a bank line logged a few days earlier', () => {
    const data = { expenses: [{ id: 'e1', amount: 6000, paymentMethod: 'MUFG', date: day(15), note: 'Electricity' }] }
    const line = only(plan([picture('mufg', [{ amount: 6000, date: '12-18', type: 'purchase' }])], { data }))
    expect(line).toMatchObject({ status: 'check', pick: false })
    expect(line.reason).toContain('15 Dec')
  })

  it('keeps one copy of a line two screenshots both show', () => {
    const lines = [coffee, { amount: 900, date: '12-17', type: 'purchase', shop: 'Aeon' }]
    const [group] = plan([picture('paypay', lines), picture('paypay', [lines[1], { amount: 300, date: '12-16', type: 'purchase' }])])
    expect(group.lines.map((l) => l.amount)).toEqual([480, 900, 300])
    expect(group.repeats).toBe(1)
  })

  it('finds everything it just saved, so importing again adds nothing', () => {
    const pictures = [
      picture('mufg', [
        { amount: 310000, date: '12-18', type: 'salary', sign: '+', text: '給与' },
        { amount: 5000, date: '12-17', sign: '-', text: 'PayPay' },
        { amount: 20000, date: '12-16', sign: '-', text: 'カード', type: 'cash' },
        { amount: 110, date: '12-16', sign: '-', text: '手数料', type: 'fee' },
        { amount: 3000, date: '12-15', sign: '+', text: 'RAVI', type: 'transfer' },
        { amount: 7000, date: '12-14', sign: '-', text: 'Docomo', type: 'purchase' },
      ]),
      picture('pasmo', [{ amount: 2000, date: '12-17', type: 'charge' }, { amount: 260, date: '12-17', type: 'ride', from: 'Meinohama', to: 'Tenjin' }]),
      picture('paypay', [{ amount: 5000, date: '12-17', type: 'charge', sign: '+' }, coffee]),
    ]
    const first = plan(pictures)
    const data = { expenses: [], income: [], recharges: [], withdrawals: [], accountEntries: [] }
    const into = { pasmoRecharges: 'recharges' }
    save(first).filter((o) => o.op === 'set').forEach((o, i) => data[into[o.name] || o.name].push({ id: `s${i}`, ...o.data }))

    const again = plan(pictures, { data })
    expect(again.flatMap((g) => g.lines).filter((l) => l.pick)).toEqual([])
    // And each account's own history adds up to what its picture showed.
    const total = (label) => buildHistory(label, { ...data, country: 'JP', accounts }).reduce((s, r) => s + r.amount, 0)
    expect(total('MUFG')).toBe(310000 - 5000 - 20000 - 110 + 3000 - 7000 - 2000)
    expect(total('PayPay')).toBe(5000 - 480)
    expect(total('Pasmo')).toBe(2000 - 260)
  })
})

describe('your own money is not spending', () => {
  it('saves a bank to PayPay charge once, as a move', () => {
    const groups = plan([
      picture('mufg', [{ amount: 5000, date: '12-17', sign: '-', text: 'ﾍﾟｲﾍﾟｲ' }]),
      picture('paypay', [{ amount: 5000, date: '12-17', type: 'charge', sign: '+' }]),
    ])
    expect(groups[0].lines[0]).toMatchObject({ kind: 'move', other: 'PayPay', pick: true })
    expect(groups[1].lines[0]).toMatchObject({ status: 'paired', pick: false })
    const ops = save(groups)
    expect(ops.map((o) => [o.name, o.data.direction, o.data.account])).toEqual([
      ['accountEntries', 'debit', 'MUFG'],
      ['accountEntries', 'credit', 'PayPay'],
    ])
  })

  it('books a Pasmo top-up from where the last one was paid', () => {
    const data = { recharges: [{ id: 'r', card: 'Pasmo', amount: 1000, paidFrom: 'PayPay', date: day(1) }] }
    const [op] = save(plan([picture('pasmo', [{ amount: 3000, date: '12-18', type: 'charge' }])], { data }))
    expect(op).toMatchObject({ name: 'pasmoRecharges', data: { card: 'Pasmo', amount: 3000, paidFrom: 'PayPay' } })
  })

  it('does not tick a PayPay charge as spending when PayPay is not in the Wallet', () => {
    const groups = planImport({
      pictures: [picture('mufg', [{ amount: 5000, date: '12-17', sign: '-', text: 'ﾍﾟｲﾍﾟｲ' }])],
      settings: { accounts: [accounts[0]] },
      today,
    })
    expect(only(groups)).toMatchObject({ status: 'check', pick: false })
    expect(only(groups).reason).toContain('PayPay')
  })

  it('keeps no Japanese word as the name of a fee or an unnamed shop', () => {
    const [fee] = save(plan([picture('mufg', [{ amount: 110, date: '12-18', text: '手数料', type: 'fee' }])]))
    expect(fee.data.reason).toBe('Bank fee')
    const [goods] = save(plan([picture('pasmo', [{ amount: 150, date: '12-18', text: '物販', type: 'purchase' }])]))
    expect(goods.data.store).toBe('')
  })

  it('books an ATM line as cash, not spending', () => {
    const [op] = save(plan([picture('mufg', [{ amount: 10000, date: '12-18', text: 'カード', type: 'cash' }])]))
    expect(op).toMatchObject({ name: 'withdrawals', data: { account: 'MUFG', amount: 10000 } })
  })

  it('sends a remittance to Transfers instead of saving it', () => {
    const groups = plan([picture('mufg', [{ amount: 80000, date: '12-18', sign: '-', text: 'Wise Payments' }])])
    expect(only(groups)).toMatchObject({ kind: 'home', status: 'skip', pick: false })
    expect(save(plan([picture('mufg', [{ amount: 80000, date: '12-18', sign: '-', text: 'Wise' }])], { edits: { [only(groups).id]: { pick: true } } }))).toEqual([])
  })
})

describe('days and bills the app adds by itself', () => {
  const ride = (amount, date = '12-18') => ({ amount, date, type: 'ride' })

  it('knows four short rides are the day commute mode already added', () => {
    const data = {
      expenses: ['toOffice', 'toHome'].map((leg) => ({ id: leg, amount: 470, paymentMethod: 'Pasmo', date: day(18), commuteTripId: `t-${leg}` })),
    }
    const [group] = plan([picture('pasmo', [ride(260), ride(210), ride(210), ride(260)])], { data })
    expect(group.lines.every((l) => l.status === 'logged')).toBe(true)
    const [more] = plan([picture('pasmo', [ride(260), ride(210)])], { data })
    expect(more.lines.map((l) => [l.status, l.pick])).toEqual([['check', false], ['check', false]])
  })

  it('leaves a commute day that is still to be asked about', () => {
    const commute = { enabled: true, startDate: '2026-12-01', perDay: 940, method: 'Pasmo', doneThrough: '2026-12-17' }
    const [group] = plan([picture('pasmo', [ride(260), ride(260, '12-12')])], { settings: { accounts, commute } })
    expect(group.lines.map((l) => l.status)).toEqual(['check', 'new'])
  })

  it('asks about a bill that is also a monthly item', () => {
    const data = { recurring: [{ id: 'r', kind: 'expense', label: 'Phone', amount: 2980, active: true, paymentMethod: 'MUFG', lastGeneratedMonth: '2026-11' }] }
    const line = { amount: 2980, date: '12-05', type: 'purchase' }
    expect(only(plan([picture('mufg', [line])], { data })).status).toBe('check')
    data.recurring[0].lastGeneratedMonth = '2026-12'
    expect(only(plan([picture('mufg', [line])], { data })).status).toBe('new')
  })

  it('marks the salary as done so Home does not ask for it again', () => {
    const pictures = [picture('mufg', [{ amount: 310000, date: '12-18', type: 'salary', text: '給与' }])]
    const ops = save(plan(pictures))
    expect(ops[0]).toMatchObject({ name: 'income', data: { source: 'Salary', account: 'MUFG' } })
    expect(ops[1]).toMatchObject({ name: 'profile', data: { salaryLoggedMonth: '2026-12' } })
    const data = { income: [{ id: 'i', source: 'Salary', amount: 305000, account: 'MUFG', date: day(1) }] }
    expect(only(plan(pictures, { data })).status).toBe('check')
  })
})

describe('changes made by hand', () => {
  it('follows a turned-round direction and keeps a ticked box', () => {
    const pictures = [picture('mufg', [{ amount: 4000, date: '12-18', text: 'TANAKA', type: 'transfer' }])]
    const { id } = only(plan(pictures))
    const line = only(plan(pictures, { edits: { [id]: { dir: 'in' } } }))
    expect(line).toMatchObject({ dir: 'in', kind: 'credit' })
    expect(only(plan(pictures, { edits: { [id]: { pick: false } } })).pick).toBe(false)
  })

  it('needs a date before a line can be saved', () => {
    const pictures = [picture('paypay', [{ amount: 500, type: 'purchase' }])]
    const groups = plan(pictures)
    expect(only(groups).problem).toMatch(/date/)
    expect(save(groups)).toEqual([])
    expect(save(plan(pictures, { edits: { [only(groups).id]: { date: '2026-12-18' } } }))).toHaveLength(1)
  })

  it('does not offer a saved line again', () => {
    const pictures = [picture('paypay', [{ amount: 500, date: '12-18', type: 'purchase' }])]
    const { id } = only(plan(pictures))
    expect(only(plan(pictures, { saved: new Set([id]), edits: { [id]: { pick: true } } }))).toMatchObject({ status: 'saved', pick: false })
  })
})

describe('what is written', () => {
  const place = importPlaces(accounts).find((p) => p.label === 'Pasmo')

  it('keeps the two stations of a ride', () => {
    const [op] = save(plan([picture('pasmo', [{ amount: 260, date: '12-18', type: 'ride', from: 'meinohama', to: 'tenjin' }])]))
    expect(op.data).toMatchObject({ category: 'Transport', paymentMethod: 'Pasmo', store: '', fromPlace: 'Meinohama', toPlace: 'Tenjin' })
  })

  it('uses the category you usually give that shop', () => {
    const data = { expenses: [{ id: 'e', store: 'Cosmos', category: 'Food', amount: 1, paymentMethod: 'Cash', date: day(1) }] }
    expect(only(plan([picture('paypay', [{ amount: 700, date: '12-18', shop: 'cosmos', type: 'purchase' }])], { data })).category).toBe('Food')
    expect(only(plan([picture('paypay', [{ amount: 700, date: '12-18', text: 'ﾛｰｿﾝ', type: 'purchase' }])])).category).toBe('Food')
  })

  it('does not file a person you paid as a shop', () => {
    const [op] = save(plan([picture('paypay', [{ amount: 1500, date: '12-18', shop: 'Kenji', type: 'sent' }])]))
    expect(op.data).toMatchObject({ store: '', note: 'To Kenji' })
  })

  it('dates a line at its own time, or noon, and never later than now', () => {
    expect(momentOf({ date: '2026-12-18', time: '08:05' }, today)).toEqual(new Date(2026, 11, 18, 8, 5))
    expect(momentOf({ date: '2026-12-20' }, today)).toEqual(new Date(2026, 11, 20, 12))
    const morning = new Date(2026, 11, 20, 9)
    expect(momentOf({ date: '2026-12-20' }, morning)).toEqual(morning)
  })

  it('tops the card up alone when the source is unknown', () => {
    expect(lineOps({ kind: 'move', dir: 'in', other: '', amount: 1000, date: '2026-12-18' }, place, { accounts, now: today })).toEqual([
      expect.objectContaining({ name: 'pasmoRecharges', data: expect.objectContaining({ paidFrom: null, amount: 1000 }) }),
    ])
  })

  it('splits a long list into commits Firestore accepts', () => {
    const lines = Array.from({ length: 80 }, (_, i) => ({ amount: 100 + i, date: '12-10', type: 'purchase' }))
    const pictures = Array.from({ length: 6 }, (_, p) => picture('paypay', lines.map((l) => ({ ...l, amount: l.amount + p * 1000 }))))
    const batches = saveBatches(plan(pictures), { accounts, now: today })
    expect(batches.length).toBe(2)
    expect(batches.every((b) => b.ops.length <= 400)).toBe(true)
    expect(batches.flatMap((b) => b.ids)).toHaveLength(480)
  })
})

describe('Indian bank and UPI', () => {
  const swiggy = { amount: 350.5, date: '12-18', shop: 'Swiggy' }
  const india = (groups) => save(groups)

  it('saves rupees, to the Indian account, with the paise', () => {
    const groups = plan([picture('inbank', [
      { ...swiggy, type: 'purchase', sign: '-' },
      { amount: 118, date: '12-17', text: 'SMS CHARGES', sign: 'Dr' },
      { amount: 2000, date: '12-16', text: 'ATM WDL', type: 'cash', sign: 'Dr' },
      { amount: 45.25, date: '12-15', text: 'INT.PD', type: 'interest', sign: 'Cr' },
    ])])
    expect(groups[0].place.label).toBe('SBI India')
    expect(groups[0].lines.map((l) => l.kind)).toEqual(['spent', 'fee', 'cash', 'credit'])
    const ops = india(groups)
    expect(ops.map((o) => o.name)).toEqual(['expenses', 'accountEntries', 'withdrawals', 'accountEntries'])
    expect(ops.every((o) => o.data.country === 'IN')).toBe(true)
    expect(ops[0].data).toMatchObject({ amount: 350.5, paymentMethod: 'SBI India', store: 'Swiggy', category: 'Food' })
    expect(ops[3].data).toMatchObject({ direction: 'credit', amount: 45.25 })
  })

  it('takes green for money in when nothing is marked', () => {
    const groups = plan([picture('upi', [
      { amount: 500, date: '12-18', shop: 'Ravi', type: 'transfer', color: 'green' },
      { amount: 120, date: '12-18', shop: 'Kumar', type: 'transfer', color: 'black' },
    ])])
    expect(groups[0].lines.map((l) => l.dir)).toEqual(['in', 'out'])
  })

  it('finds a payment you logged as UPI', () => {
    const expenses = [{ id: 'u', amount: 350.5, country: 'IN', paymentMethod: 'UPI', date: day(18), note: 'Dinner' }]
    const line = only(plan([picture('inbank', [{ ...swiggy, sign: '-' }])], { data: { expenses } }))
    expect(line).toMatchObject({ status: 'logged', paidAs: 'UPI', reason: 'Already in the app: Dinner' })
  })

  it('saves a payment once when the bank and the UPI app both show it', () => {
    const bank = picture('inbank', [{ amount: 350.5, date: '12-18', text: 'UPI/DR/6234/SWIGGYBLR', sign: '-' }])
    const upi = picture('upi', [{ ...swiggy, type: 'purchase' }, { amount: 90, date: '12-18', shop: 'Tea', type: 'purchase' }])
    const groups = plan([upi, bank])
    const [inBank, inUpi] = [groups.find((g) => g.app === 'inbank'), groups.find((g) => g.app === 'upi')]
    expect(inUpi.lines.map((l) => l.status)).toEqual(['paired', 'new'])
    // The bank's line is kept and takes the readable name.
    expect(inBank.lines[0]).toMatchObject({ status: 'new', shop: 'Swiggy', category: 'Food' })
    expect(india(groups).map((o) => o.data.store)).toEqual(['Swiggy', 'Tea'])
    // A name typed by hand is not replaced.
    const typed = plan([upi, bank], { edits: { [inBank.lines[0].id]: { shop: 'Office lunch' } } })
    expect(typed.find((g) => g.app === 'inbank').lines[0].shop).toBe('Office lunch')
  })

  it('leaves money from Japan to Transfers, and knows one that is there', () => {
    const wise = picture('inbank', [{ amount: 55000, date: '12-18', text: 'NEFT CR WISE PAYMENTS', sign: 'Cr' }])
    expect(only(plan([wise]))).toMatchObject({ kind: 'home', status: 'skip', pick: false })
    const transfers = [{ id: 't', fromAccount: 'MUFG', toAccount: 'SBI India', amountSent: 100000, amountReceived: 55000, date: day(16) }]
    expect(only(plan([wise], { data: { transfers } }))).toMatchObject({ status: 'logged', pick: false })
  })

  it('falls back to plain UPI without an Indian account, where nothing can come in', () => {
    const groups = planImport({
      pictures: [picture('upi', [{ ...swiggy, sign: '-' }, { amount: 500, date: '12-18', shop: 'Ravi', sign: '+' }])],
      settings: { accounts: accounts.slice(0, 2) }, today,
    })
    expect(groups[0].place.label).toBe('UPI')
    expect(groups[0].lines.map((l) => l.status)).toEqual(['new', 'skip'])
    expect(india(groups)[0].data).toMatchObject({ country: 'IN', paymentMethod: 'UPI', amount: 350.5 })
    // A bank's own history cannot be plain UPI without asking.
    const bank = planImport({ pictures: [picture('inbank', [{ ...swiggy, sign: '-' }])], settings: {}, today })
    expect(bank[0].place).toBeNull()
  })

  it('never offers a yen-only kind for rupees, or the other way round', () => {
    const labels = (dir, place) => kindsFor(dir, place).map((k) => k.label)
    const [mufg] = importPlaces(accounts)
    const [sbi, upi] = importPlaces(accounts, 'IN')
    expect(labels('in', sbi)).toEqual(['From Japan', 'My own money', 'Cash put in', 'Other money in'])
    expect(labels('out', sbi)).not.toContain('Sent to India')
    expect(labels('in', mufg)).not.toContain('From Japan')
    expect(labels('out', upi)).toEqual(['Spent'])
  })
})

describe('PayPay: points, top-ups and money back', () => {
  const ride = (amount, date, more = {}) => ({ amount, date, type: 'purchase', shop: 'HELLO CYCLING', ...more })
  const back = (amount, date, more = {}) => ({ amount, date, type: 'refund', shop: 'HELLO CYCLING', ...more })

  it('reads a top-up on PayPay alone as money from the bank, saved on both sides', () => {
    const groups = plan([picture('paypay', [{ amount: 3000, date: '12-18', type: 'charge', sign: '+', text: 'チャージ' }])])
    expect(only(groups)).toMatchObject({ kind: 'move', dir: 'in', other: 'MUFG', pick: true })
    expect(save(groups).map((o) => [o.name, o.data.direction, o.data.account])).toEqual([
      ['accountEntries', 'debit', 'MUFG'],
      ['accountEntries', 'credit', 'PayPay'],
    ])
  })

  it('reads points as points, never as yen', () => {
    const read = cleanReading({ app: 'paypay', confidence: 1, points: '1,234', lines: [{ amount: '+15pt', date: '12-18', type: 'points', text: 'ポイント付与' }] }, { today })
    expect(read.points).toBe(1234)
    expect(read.lines[0]).toMatchObject({ amount: 15, type: 'points' })

    const groups = plan([{ id: 'pp', ...read }])
    expect(only(groups)).toMatchObject({ kind: 'points', dir: 'in', pick: true })
    const ops = save(groups)
    expect(ops).toEqual([expect.objectContaining({ name: 'storePoints', data: expect.objectContaining({ store: 'PayPay', amount: 15 }) })])
  })

  it('leaves points out on any app but PayPay', () => {
    const line = only(plan([picture('mufg', [{ amount: 15, date: '12-18', type: 'points' }])]))
    expect(line).toMatchObject({ status: 'skip', pick: false })
  })

  it('counts only the yen part of a payment PayPay Points helped pay', () => {
    const groups = plan([picture('paypay', [{ amount: 1000, points: 100, date: '12-18', type: 'purchase', shop: 'Lawson' }])])
    expect(only(groups).points).toBe(100)
    const ops = save(groups)
    expect(ops.map((o) => [o.name, o.data.amount])).toEqual([['storePoints', -100], ['expenses', 900]])
    expect(ops[1].data.note).toBe('Plus 100 PayPay Points')

    // Saved, it is found again by its yen part.
    const data = { expenses: [{ id: 'x', ...ops[1].data }], storePoints: [{ id: 'y', ...ops[0].data }] }
    expect(only(plan([picture('paypay', [{ amount: 1000, points: 100, date: '12-18', type: 'purchase', shop: 'Lawson' }])], { data })).status).toBe('logged')
  })

  it('takes points typed by hand, never more than the payment', () => {
    const pictures = [picture('paypay', [{ amount: 500, date: '12-18', type: 'purchase', shop: 'Lawson' }])]
    const id = pictures[0].lines.length && `${pictures[0].id}-0`
    expect(only(plan(pictures, { edits: { [id]: { points: 200 } } })).points).toBe(200)
    expect(only(plan(pictures, { edits: { [id]: { points: 900 } } })).points).toBe(500)
    // All in points: only the points are saved, and found again next time.
    const ops = save(plan(pictures, { edits: { [id]: { points: 500 } } }))
    expect(ops.map((o) => [o.name, o.data.amount])).toEqual([['storePoints', -500]])
    const data = { storePoints: [{ id: 's', ...ops[0].data }] }
    expect(only(plan(pictures, { edits: { [id]: { points: 500 } }, data })).status).toBe('logged')
  })

  it('a bike share that holds one amount and charges another is saved once, for what it cost', () => {
    const [group] = plan([picture('paypay', [ride(130, '12-18'), back(300, '12-18'), ride(300, '12-18')])])
    const [paid, cancel, hold] = group.lines
    expect(hold).toMatchObject({ status: 'skip', pick: false })
    expect(cancel).toMatchObject({ status: 'paired', pick: false })
    expect(paid).toMatchObject({ status: 'new', pick: true, category: 'Transport' })
    expect(save([group]).map((o) => [o.name, o.data.amount])).toEqual([['expenses', 130]])
  })

  it('takes a part refund off its payment', () => {
    const groups = plan([picture('paypay', [back(170, '12-19'), ride(300, '12-17')])])
    expect(groups[0].lines[0]).toMatchObject({ status: 'paired' })
    expect(groups[0].lines[1]).toMatchObject({ status: 'new', refunded: 170 })
    const [op] = save(groups)
    expect(op.data).toMatchObject({ amount: 130, note: 'After ¥170 back' })
    // Saved, the payment is found again with its refund taken off.
    const data = { expenses: [{ id: 'x', ...op.data }] }
    expect(plan([picture('paypay', [back(170, '12-19'), ride(300, '12-17')])], { data })[0].lines.filter((l) => l.pick)).toEqual([])
  })

  it('changes a payment already in the app when its money back is ticked', () => {
    const paid = { id: 'e1', amount: 300, paymentMethod: 'PayPay', store: 'HELLO CYCLING', category: 'Transport', date: day(17), country: 'JP' }
    const pictures = [picture('paypay', [back(170, '12-19'), ride(300, '12-17')])]
    const [group] = plan(pictures, { data: { expenses: [paid] } })
    const [refund, payment] = group.lines
    expect(payment.status).toBe('logged')
    expect(refund).toMatchObject({ status: 'check', kind: 'refund', pick: false })
    expect(refund.reason).toContain('make that payment ¥130')

    const ticked = plan(pictures, { data: { expenses: [paid] }, edits: { [refund.id]: { pick: true } } })
    expect(save(ticked)).toEqual([{
      op: 'update', name: 'expenses', id: 'e1', data: { amount: 130 },
      undo: { op: 'update', name: 'expenses', id: 'e1', data: { amount: 300 } },
    }])

    // All of it back: the payment goes, and Undo puts it back as it was.
    const full = [picture('paypay', [back(300, '12-19'), ride(300, '12-17')])]
    const gone = plan(full, { data: { expenses: [paid] }, edits: { [`${full[0].id}-0`]: { pick: true } } })
    const [del] = save(gone)
    expect(del).toMatchObject({ op: 'delete', name: 'expenses', id: 'e1', undo: { op: 'set', id: 'e1' } })
    expect(del.undo.data).not.toHaveProperty('id')
    expect(del.undo.data.amount).toBe(300)
  })

  it('does not pair money back with another shop', () => {
    const [group] = plan([picture('paypay', [back(300, '12-19'), { amount: 300, date: '12-18', type: 'purchase', shop: 'Lawson' }])])
    expect(group.lines.map((l) => l.status)).toEqual(['new', 'new'])
  })

  it('offers PayPay Points as a kind only on PayPay', () => {
    const labels = (dir, place) => kindsFor(dir, place).map((k) => k.label)
    expect(labels('in', { label: 'PayPay', kind: 'account', country: 'JP' })).toContain('PayPay Points')
    expect(labels('in', { label: 'MUFG', kind: 'account', country: 'JP' })).not.toContain('PayPay Points')
  })
})

describe('money back with no shop named', () => {
  it('pairs it only with a payment of the same amount within two days', () => {
    const lines = [
      { amount: 300, date: '12-19', type: 'refund', text: '返金' },
      { amount: 300, date: '12-18', type: 'purchase', shop: 'HELLO CYCLING' },
      { amount: 300, date: '12-10', type: 'purchase', shop: 'Lawson' },
    ]
    const [group] = plan([picture('paypay', lines)])
    expect(group.lines.map((l) => l.status)).toEqual(['paired', 'skip', 'new'])
  })
})

describe('when the picture does not say which way', () => {
  it('reads PayPay green as money in and black as money out', () => {
    const [group] = plan([picture('paypay', [
      { amount: 1000, date: '12-18', color: 'green', type: 'other', text: '受け取り' },
      { amount: 500, date: '12-18', color: 'black', type: 'other', text: '送る' },
    ])])
    expect(group.lines.map((l) => [l.dir, l.by, l.status])).toEqual([['in', 'colour', 'new'], ['out', 'colour', 'new']])
  })

  it('keeps black as money out on PayPay when every line is black', () => {
    const [group] = plan([picture('paypay', [
      { amount: 700, date: '12-18', color: 'black', type: 'purchase', shop: 'Lawson' },
      { amount: 300, date: '12-17', color: 'black', type: 'other', text: '支払い' },
    ])])
    expect(group.lines[1]).toMatchObject({ dir: 'out', by: 'colour', status: 'new' })
  })

  it('never ticks a line on a guess: it waits to be checked', () => {
    const pictures = [picture('mufg', [{ amount: 4000, date: '12-18', type: 'other', text: 'ﾌﾘｺﾐ' }])]
    const [line] = plan(pictures)[0].lines
    expect(line).toMatchObject({ by: 'guess', status: 'check', pick: false })
    expect(line.reason).toMatch(/Not sure if this is money in or out/)
    // Once a way is chosen, it is ticked like any other.
    expect(plan(pictures, { edits: { [line.id]: { dir: 'in' } } })[0].lines[0]).toMatchObject({ dir: 'in', status: 'new', pick: true })
  })
})

describe('PayPay in English, as its History screen prints it', () => {
  const at = (date, time, amount, text, more = {}) => ({ date, time, amount, text, color: 'black', status: 'Payment Completed', ...more })
  const topUp = (date, time, amount) =>
    at(date, time, amount, 'Top-Up from 三菱ＵＦＪ銀行', { type: 'charge', color: 'green', status: 'Top-Up Completed' })
  const lines = [
    at('2026/12/19', '14:13', '300 pt', 'PayPay Points', { type: 'points', color: 'green', status: 'Award in Process' }),
    at('2026/12/18', '00:40', '220 yen', 'HELLO CYCLING', { type: 'purchase', shop: 'HELLO CYCLING' }),
    at('2026/12/18', '00:37', '2,000 yen', 'HELLO CYCLING', { type: 'purchase', shop: 'HELLO CYCLING', color: 'grey', status: 'Payment Canceled', struck: true }),
    topUp('2026/12/18', '00:37', '2,000 yen'),
    at('2026/12/12', '19:30', '1,800 yen', 'Cinema WEB', { type: 'purchase', shop: 'Cinema' }),
    topUp('2026/12/12', '19:30', '1,800 yen'),
  ]

  it('reads every line, not only the points', () => {
    const [group] = plan([picture('paypay', lines)])
    expect(group.lines.map((l) => [l.amount, l.kind, l.dir, l.status])).toEqual([
      [300, 'points', 'in', 'new'],
      [220, 'spent', 'out', 'new'],
      [2000, 'spent', 'out', 'skip'],
      [2000, 'move', 'in', 'new'],
      [1800, 'spent', 'out', 'new'],
      [1800, 'move', 'in', 'new'],
    ])
    expect(group.lines[2].reason).toMatch(/Cancelled/)
    expect(group.lines[3].other).toBe('MUFG')
  })

  it('keeps the name of a bike share read as a ride', () => {
    const bike = at('2026/12/18', '00:40', '220 yen', 'HELLO CYCLING', { type: 'ride', shop: 'Hello Cycling' })
    const train = { amount: 210, date: '12-18', type: 'ride', from: 'Shibuya', to: 'Shinjuku' }
    expect(only(plan([picture('paypay', [bike])]))).toMatchObject({ shop: 'Hello Cycling', category: 'Transport', dir: 'out' })
    expect(only(plan([picture('pasmo', [train])])).shop).toBe('')
  })

  it('saves the payments, the top-ups from MUFG and the points, and never the cancelled hold', () => {
    const ops = save(plan([picture('paypay', lines)]))
    expect(ops.map((o) => [o.name, o.data.amount, o.data.direction ?? o.data.paymentMethod ?? o.data.store])).toEqual([
      ['storePoints', 300, 'PayPay'],
      ['expenses', 220, 'PayPay'],
      ['accountEntries', 2000, 'debit'],
      ['accountEntries', 2000, 'credit'],
      ['expenses', 1800, 'PayPay'],
      ['accountEntries', 1800, 'debit'],
      ['accountEntries', 1800, 'credit'],
    ])
  })

  it('keeps a payment and its same-minute top-up apart across two pictures', () => {
    const [group] = plan([picture('paypay', [lines[5]]), picture('paypay', [lines[4], lines[5]])])
    expect(group.lines.map((l) => l.kind)).toEqual(['move', 'spent'])
    expect(group.repeats).toBe(1)
  })
})

describe('a House bill paid with PayPay', () => {
  // Made up: a gas bill uploaded on House, paid through PayPay to the landlord.
  const gas = (more = {}) => ({
    id: 'g1', amount: 4200, category: 'Bills', store: 'Sample Gas', paymentMethod: 'MUFG', country: 'JP', note: 'Gas bill',
    date: day(15), utility: { kind: 'gas', from: '2026-10-10', to: '2026-11-09', dueDate: '2026-12-10', period: '2026-11' }, ...more,
  })
  const pay = { amount: '4,200 yen', date: '2026/12/11', time: '18:10', text: 'Sample Housing', shop: 'Sample Housing', type: 'purchase', color: 'black' }

  it('is that bill, marked paid with PayPay that day, never a second payment', () => {
    const groups = plan([picture('paypay', [pay])], { data: { expenses: [gas()] } })
    expect(only(groups)).toMatchObject({ kind: 'bill', billLabel: 'Gas bill', status: 'new', pick: true })
    expect(only(groups).reason).toBe('Your gas bill (10 Oct – 9 Nov). Marked paid with PayPay on 11 Dec, not added again.')
    const ops = save(groups)
    expect(ops).toHaveLength(1)
    expect(ops[0]).toMatchObject({ op: 'update', name: 'expenses', id: 'g1', data: { paymentMethod: 'PayPay', date: new Date(2026, 11, 11, 18, 10) } })
    expect(ops[0].undo).toEqual({ op: 'update', name: 'expenses', id: 'g1', data: { paymentMethod: 'MUFG', date: day(15) } })
  })

  it('keeps only the bill when the payment was saved as well', () => {
    const extra = { id: 'x1', amount: 4200, category: 'Other', store: 'Sample Housing', paymentMethod: 'PayPay', country: 'JP', date: new Date(2026, 11, 11, 18, 10) }
    const groups = plan([picture('paypay', [pay])], { data: { expenses: [gas(), extra] } })
    expect(only(groups)).toMatchObject({ kind: 'bill', status: 'new', pick: true })
    expect(only(groups).reason).toMatch(/^Saved twice: as “Sample Housing” and as your gas bill/)
    const ops = save(groups)
    expect(ops.map((o) => [o.op, o.id])).toEqual([['update', 'g1'], ['delete', 'x1']])
    expect(ops[1].undo).toMatchObject({ op: 'set', name: 'expenses', id: 'x1', data: { amount: 4200, store: 'Sample Housing' } })
  })

  it('leaves a bill already paid with PayPay that day alone', () => {
    const data = { expenses: [gas({ paymentMethod: 'PayPay', date: new Date(2026, 11, 11, 12) })] }
    expect(only(plan([picture('paypay', [pay])], { data }))).toMatchObject({ status: 'logged', pick: false })
  })

  it('is a plain payment when no bill has its amount, or when you say so', () => {
    const data = { expenses: [gas()] }
    expect(only(plan([picture('paypay', [{ ...pay, amount: '4,300 yen' }])], { data }))).toMatchObject({ kind: 'spent' })
    const pictures = [picture('paypay', [pay])]
    const [line] = plan(pictures, { data })[0].lines
    expect(plan(pictures, { data, edits: { [line.id]: { kind: 'spent' } } })[0].lines[0]).toMatchObject({ kind: 'spent', pick: true })
  })

  it('never takes a bill months away', () => {
    const data = { expenses: [gas({ date: day(15), utility: { kind: 'gas', from: '2026-06-10', to: '2026-07-09', dueDate: '2026-08-10' } })] }
    // Paid in August, it is not December's payment.
    data.expenses[0].date = new Date(2026, 7, 9)
    expect(only(plan([picture('paypay', [pay])], { data }))).toMatchObject({ kind: 'spent' })
  })
})

describe('a row cut off at the top of a picture', () => {
  const topUp = (amount, time, date = '2026/11/22') =>
    ({ date, time, amount, text: 'Top-Up from 三菱ＵＦＪ銀行', type: 'charge', color: 'green', status: 'Top-Up Completed' })
  const ride = { date: '2026/11/21', time: '12:40', amount: '600 yen', text: 'HELLO CYCLING', shop: 'HELLO CYCLING', type: 'purchase' }

  it('is held back when another picture shows that minute and name with another amount', () => {
    // The second picture begins with the row the first ended on, half under the
    // header, and its amount was misread.
    const [group] = plan([
      picture('paypay', [ride, topUp('2,000 yen', '11:52')]),
      picture('paypay', [topUp('1,000 yen', '11:52'), { ...ride, date: '2026/11/20', time: '09:00' }]),
    ])
    expect(group.lines.map((l) => [l.amount, l.status, l.pick])).toEqual([
      [600, 'new', true],
      [2000, 'new', true],
      [1000, 'check', false],
      [600, 'new', true],
    ])
    expect(group.lines[2].reason).toMatch(/^Probably cut off at the edge of the picture: another picture shows this time and name as ¥2,000/)
  })

  it('keeps two real lines of one minute in the middle of a list', () => {
    const [group] = plan([
      picture('paypay', [ride, topUp('2,000 yen', '11:52'), ride]),
      picture('paypay', [ride, topUp('500 yen', '11:52'), { ...ride, time: '13:00' }]),
    ])
    expect(group.lines.filter((l) => l.kind === 'move').map((l) => [l.amount, l.status])).toEqual([[2000, 'new'], [500, 'new']])
  })
})
