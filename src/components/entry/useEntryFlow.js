import { useEffect, useRef, useState } from 'react'
import { useSettings } from '../../hooks/useSettings'
import { useCollection } from '../../hooks/useCollection'
import { useQueuedSave } from '../../hooks/useQueuedSave'
import { useToast } from '../../context/ToastContext'
import { formatByCountry, formatJPY, toDate, toDateInputValue, dateFromInput } from '../../lib/format'
import { loadLastPayment, saveLastPayment } from '../../lib/lastPayment'
import { PREPAID_CARDS } from '../../lib/wallet'
import { recordAmount } from '../../lib/quickAmounts'
import { normalizeStore, recordStore, topStores } from '../../lib/stores'
import { isRouteCategory, normalizePlace, recentPlaces, recordPlaces } from '../../lib/route'
import { fundingSources, countryOf } from '../../lib/money'
import { methodCountry } from '../../lib/constants'
import { activeTrip } from '../../lib/trips'
import { groupOwner, mirrorEditOps } from '../../lib/sharedGroups'
import { STEPS } from './entryFlowConfig'

export function useEntryFlow({ initial, initialDate, receipt, onClose, onSaved }) {
  const { settings } = useSettings()
  // Where each kind of entry is written:
  //   expenses       — spending
  //   pasmoRecharges — card top-ups. NOT expenses: they move money bank →
  //                    prepaid card, and the spending happens later.
  //   accountEntries — plain money in/out of an account (interest, a bank fee,
  //                    a UPI credit). Only moves that account's balance.
  //   withdrawals    — cash pulled out of a bank account: the account drops,
  //                    the notes in your pocket rise. Same record as Cash page.
  // Every save goes through useQueuedSave: the sheet closes once the write is
  // on the phone, and the upload finishes in the background.
  const save = useQueuedSave()
  // Shared-group link: an expense can also be dropped into a group ledger,
  // where it splits equally between the members (Groups tab).
  const { data: groups } = useCollection('groups')
  const { toast } = useToast()

  // The trip currently running, so a new expense can tag itself to it.
  const trips = useCollection('trips')
  const onTrip = activeTrip(trips.data)

  // For new entries, preselect the last-used payment method so step 3 is a confirm-tap.
  const lastPayment = initial?.id ? null : loadLastPayment()

  const [stepIndex, setStepIndex] = useState(initial ? STEPS.length - 1 : 0)
  const [amount, setAmount] = useState(initial?.amount ? String(initial.amount) : '0')
  const [category, setCategory] = useState(initial?.category || null)
  const [paymentMethod, setPaymentMethod] = useState(
    initial?.paymentMethod || lastPayment?.paymentMethod || null
  )
  // A remembered method that can only hold one currency decides the country
  // itself. Remembering the pair as-saved is what let a stale 'IN' ride along
  // with a yen-only card: the method was preselected, the country came from the
  // same memory, and a confirm-tap never corrected it.
  const [countryChoice, setCountry] = useState(
    // countryOf first, so EDITING a record shows the currency it is actually
    // read as — an Edenred expense stored as 'IN' opens as the yen it is,
    // and saving puts the right value back rather than writing the old one out
    // again.
    //
    // A DRAFT (a quick-add link, a parsed line) is not a record yet: countryOf
    // would fall back to yen for anything that did not say, and an Indian
    // account named in the link has to decide instead — see `country` below.
    (initial?.id && countryOf(initial)) ||
      (initial && (methodCountry(initial.paymentMethod) || initial.country)) ||
      (lastPayment?.paymentMethod && methodCountry(lastPayment.paymentMethod)) ||
      lastPayment?.country ||
      null
  )
  const accounts = settings?.accounts || []
  // An account holds one currency, so on a NEW entry paying from it settles the
  // country. Worked out on every render rather than stored once, because the
  // settings arrive after the first one: `/quick-add?payment=ICICI Debit` used
  // to open, and save, as yen. An edit keeps the record's own country until a
  // different method is picked — an account's country can be changed later,
  // and its old records keep theirs.
  const paidFromAccount = initial?.id ? null : accounts.find((a) => a.label === paymentMethod)
  const country = paidFromAccount ? paidFromAccount.country || 'JP' : countryChoice
  const [note, setNote] = useState(initial?.note || '')
  // What a photographed receipt listed, shown on the confirm step so the total
  // can be checked against the items before saving.
  const [receiptLines, setReceiptLines] = useState([])
  // Where the money was spent. Free text (shops change, no fixed list), but
  // backed by chips + a datalist of your own past shops so it stays one tap
  // for regulars and spellings stay consistent enough to rank later.
  const [store, setStore] = useState(initial?.store || '')
  const [storeSuggestions] = useState(() => topStores())
  // A journey's two ends. Only surfaced for Transport, but held here for every
  // category so switching category back and forth never loses what was typed.
  const [fromPlace, setFromPlace] = useState(initial?.fromPlace || '')
  const [toPlace, setToPlace] = useState(initial?.toPlace || '')
  const [placeSuggestions] = useState(() => recentPlaces())
  // A fresh entry can be pre-dated (e.g. logging trip expenses days later) via
  // initialDate, while still walking the full amount → category → pay flow.
  const [dateStr, setDateStr] = useState(
    initial?.date
      ? toDateInputValue(toDate(initial.date))
      : initialDate
        ? toDateInputValue(toDate(initialDate))
        : toDateInputValue(new Date())
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  // What gets saved as the date. An edit left on the same day keeps the
  // record's exact original moment — rebuilding it from the day moved a past
  // record to noon and today's to "now", and card anchors and cash counts
  // compare exact times. Null when the date box is not a real day.
  const entryDate = () => dateFromInput(dateStr, initial?.id ? initial.date : null)

  // Top-up mode: chosen instead of a category on step 2. The entry stops being
  // an expense and becomes a card load — the "payment method" step turns into
  // "paid from", and that account is what loses the money.
  const [topUpCard, setTopUpCard] = useState(null)
  const isTopUp = !!topUpCard
  const topUpMeta = PREPAID_CARDS.find((c) => c.name === topUpCard)
  // Company cards (Edenred) are loaded by the employer — nothing of the user's
  // own money moves, so there's no source account to pick.
  const isCompanyCard = !!topUpMeta?.company
  // Only cards you fund yourself can be topped up from this flow.
  const selfFundedCards = PREPAID_CARDS.filter((c) => !c.company)

  // Money-move mode: 'credit' (money came into an account) or 'debit' (money
  // left it) for anything that isn't spending or salary — bank interest, a
  // fee, a UPI credit. Chosen instead of a category, like a top-up: step 3
  // becomes "which account", step 4 asks why.
  const [moveDirection, setMoveDirection] = useState(null)
  const isMove = !!moveDirection
  const isCredit = moveDirection === 'credit'

  // Two more ways this sheet is used:
  //   'withdraw' — cash taken out of a bank account (bank down, pocket up)
  //   'split'    — one lump sum (a day's ¥10,000, say) broken into the things
  //                it actually went on, each logged as its own expense
  //   'bonus'    — a work bonus: real income AND pure profit, so it books both
  const [special, setSpecial] = useState(null)
  const isWithdraw = special === 'withdraw'
  const isSplit = special === 'split'
  const isBonus = special === 'bonus'
  const isExpense = !isTopUp && !isMove && !isWithdraw && !isSplit && !isBonus
  const [splitRows, setSplitRows] = useState([{ what: '', category: 'Food', amount: '' }])

  // Who is this purchase for? Four choices:
  //   'mine'   — fully my own spend (default, no ledger entry)
  //   'split'  — shared between me and one or more friends
  //   'friend' — the whole amount is on one or more friends' behalf
  //   'group'  — shared household buy: also logged in a Groups-tab ledger,
  //              where it splits equally between the group's members
  // All but 'mine' create linked records alongside the expense. Only offered
  // for new expenses so edits can't duplicate ledger rows.
  // A loan arrives already knowing it is one. Opening in 'friend' mode is what
  // puts the row in the Friend ledger: with a single friend and equal shares,
  // their share is the whole amount, which is exactly what being owed it means.
  const [whoFor, setWhoFor] = useState(
    (initial?.lentTo || initial?.isLoan) && !initial?.id ? 'friend' : 'mine'
  )
  const forFriend = whoFor === 'split' || whoFor === 'friend'
  const [groupId, setGroupId] = useState(null)
  // A group settles in ONE currency (group.country), and the mirror copies the
  // amount across as a bare number — so a ¥3,000 dinner put into a rupee group
  // became ₹3,000 owed. Only groups in this expense's currency are offered, and
  // one is preselected only when it is the only one there is.
  const groupOptions = groups.filter((g) => (g.country || 'JP') === (country || 'JP'))
  const selectedGroup =
    groupOptions.find((g) => g.id === groupId) || (groupOptions.length === 1 ? groupOptions[0] : null)

  // How the amount is divided among the friends:
  //   'equal'   — same slice for everyone (me included when splitting)
  //   'percent' — each friend takes a % of the total
  //   'custom'  — type exactly what each person's part is (what they got),
  //               plus an optional different "pays you" amount for markup
  const [splitMode, setSplitMode] = useState('equal')
  // One row per friend. pct is used in percent mode; part/pays in custom mode.
  const [friends, setFriends] = useState([
    { name: initial?.lentTo || '', pct: '', part: '', pays: '' },
  ])

  // Money handed over rather than spent. Only ever set by a draft that said so.
  const isLoan = Boolean(initial?.lentTo || initial?.isLoan) && !initial?.id

  const amountNum = parseFloat(amount) || 0

  // Money is rounded to what the currency can actually be paid in: whole yen,
  // or paise. Rounding yen to 0.01 made ¥1,000 three ways a debt of 333.33
  // that a friend handing over ¥333 could never settle.
  const scale = (country || 'JP') === 'IN' ? 100 : 1
  const toUnit = (v) => Math.round(v * scale) / scale

  // Split math: what each line costs, what's still unaccounted for. Money left
  // over isn't lost — it's simply still in your pocket, so it stays unlogged.
  const splitCalcs = splitRows.map((r) => ({ ...r, value: parseFloat(r.amount) || 0 }))
  const splitTotal = splitCalcs.reduce((s, r) => s + r.value, 0)
  const splitLeft = Math.round((amountNum - splitTotal) * 100) / 100
  const setSplitField = (i, field, value) =>
    setSplitRows((rows) => rows.map((r, idx) => (idx === i ? { ...r, [field]: value } : r)))

  // Per-friend money math for the chosen mode. Returns share (their slice of
  // the actual cost) and due (what they give back — same as share unless a
  // custom "pays" was typed).
  const friendCalcs = friends.map((f) => {
    let share = 0
    if (splitMode === 'equal') {
      // Equal parts: when splitting, I count as one head too. Rounded DOWN
      // to the coin, so the parts never add up to more than was paid; the odd
      // yen stays with me (split) or goes to the last friend (below).
      const heads = friends.length + (whoFor === 'split' ? 1 : 0)
      share = heads > 0 ? Math.floor((amountNum / heads) * scale + 1e-9) / scale : 0
    } else if (splitMode === 'percent') {
      share = toUnit(((parseFloat(f.pct) || 0) / 100) * amountNum)
    } else {
      share = toUnit(parseFloat(f.part) || 0)
    }
    const due = splitMode === 'custom' && f.pays !== '' ? toUnit(parseFloat(f.pays) || 0) : share
    return { ...f, share, due }
  })

  // Fully for friends: rounding can leave a coin or two unassigned — push it
  // onto the last friend so the shares add up to the exact total. Only a
  // rounding residue moves; percentages that genuinely fall short stay short
  // and are refused on save.
  if (whoFor === 'friend' && splitMode !== 'custom' && friendCalcs.length > 0) {
    const residue = toUnit(amountNum - friendCalcs.reduce((s, f) => s + f.share, 0))
    if (residue !== 0 && Math.abs(residue) <= friendCalcs.length / scale) {
      const last = friendCalcs[friendCalcs.length - 1]
      last.share = toUnit(last.share + residue)
      last.due = last.share
    }
  }

  const sharesTotal = toUnit(friendCalcs.reduce((s, f) => s + f.share, 0))
  const duesTotal = toUnit(friendCalcs.reduce((s, f) => s + f.due, 0))
  const myPart = toUnit(amountNum - sharesTotal) // what's left is mine

  // Row helpers for the friend list UI
  const setFriendField = (i, field, value) =>
    setFriends((rows) => rows.map((r, idx) => (idx === i ? { ...r, [field]: value } : r)))
  const addFriendRow = () => setFriends((rows) => [...rows, { name: '', pct: '', part: '', pays: '' }])
  const removeFriendRow = (i) => setFriends((rows) => rows.filter((_, idx) => idx !== i))

  const step = STEPS[stepIndex]

  const goNext = () => setStepIndex((i) => Math.min(i + 1, STEPS.length - 1))
  const goBack = () => {
    if (stepIndex === 0) {
      onClose()
    } else if (isTopUp && isCompanyCard && STEPS[stepIndex] === 'confirm') {
      // Company cards skip "paid from" on the way in — skip it going back too.
      setStepIndex(STEPS.indexOf('category'))
    } else {
      setStepIndex((i) => i - 1)
    }
  }

  // A receipt draft fills the fields it could read and then hands over.
  //
  // It lands on the payment step with everything else already filled, and the
  // card is still tapped by hand: the card decides the currency, and paper is
  // not sure which card it was. The one it suggests (printed on the receipt, or
  // how you usually pay at that shop) is shown picked, so that tap is one tap,
  // and nothing is written until the confirm after it.
  const applyReceipt = (draft) => {
    const r = draft.record
    if (r.amount) setAmount(String(r.amount))
    if (r.category) setCategory(r.category)
    if (r.store) setStore(r.store)
    if (r.date) setDateStr(toDateInputValue(r.date))
    setReceiptLines(draft.lineItems || [])
    const method = draft.suggestedMethod
    if (method) {
      setPaymentMethod(method)
      // A card or UPI knows its currency and an account brings its own (see
      // `country`). Cash can be either, so a receipt printed in rupees or yen
      // says which.
      setCountry(methodCountry(method) || (method === 'Cash' ? draft.printedCurrency || 'JP' : null))
    }
    setStepIndex(STEPS.indexOf('payment'))
  }

  // Opened from Home's "Scan receipt": the photo was read before the sheet opened.
  const receiptApplied = useRef(false)
  useEffect(() => {
    if (!receipt || receiptApplied.current) return
    receiptApplied.current = true
    applyReceipt(receipt)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [receipt])

  const handleSelectPayment = (opt) => {
    setPaymentMethod(opt.label)
    if (opt.country) {
      setCountry(opt.country)
      goNext()
      return
    }
    // Cash holds both currencies, so it never inherits rupees from a
    // different method: UPI then Cash used to skip ahead still in ₹. Re-tapping
    // Cash keeps the currency it already had (the remembered cash payment);
    // coming from a yen method keeps yen, the home default; coming from a
    // rupee one it stops and asks.
    const switching = opt.label !== paymentMethod
    if (switching && country && country !== 'JP') {
      setCountry(null) // the yen / rupees picker shows under the grid
      return
    }
    if (!country) return // nothing chosen yet — the picker asks
    setCountry(country)
    goNext()
  }

  // Credited / Debited on step 2: the entry stops being an expense and becomes
  // a plain balance move on whichever account is picked next.
  // Cash withdrawal or a split of this amount — both replace the category.
  const handleSelectSpecial = (kind) => {
    if (navigator.vibrate) navigator.vibrate(8)
    setSpecial(kind)
    setTopUpCard(null)
    setMoveDirection(null)
    setCategory(null)
    setError('')
    if (kind === 'withdraw') {
      // Only a real bank account can be withdrawn from.
      if (!accounts.some((a) => a.label === paymentMethod)) setPaymentMethod(null)
    }
    if (kind === 'bonus') {
      // A bonus is paid INTO somewhere — a spending method carried over from a
      // previous entry (Pasmo, UPI) would be nonsense here.
      const targets = ['Cash', ...accounts.map((a) => a.label)]
      if (!targets.includes(paymentMethod)) setPaymentMethod(null)
      setNote('')
    }
    goNext()
  }

  const handleSelectMove = (direction) => {
    if (navigator.vibrate) navigator.vibrate(8)
    setMoveDirection(direction)
    setSpecial(null)
    setTopUpCard(null)
    setCategory(null)
    setPaymentMethod(null)
    setCountry(null)
    setNote('')
    setError('')
    goNext()
  }

  // Picking a card on step 2 switches the whole entry into top-up mode.
  const handleSelectTopUp = (card) => {
    if (navigator.vibrate) navigator.vibrate(8)
    setTopUpCard(card.name)
    setMoveDirection(null)
    setSpecial(null)
    setCategory(null)
    setCountry('JP') // prepaid cards are yen-only
    setError('')
    if (card.company) {
      setPaymentMethod(null) // company money — nothing of yours is deducted
      setStepIndex(STEPS.indexOf('confirm'))
    } else {
      // A prefilled expense method (Pasmo, UPI…) isn't a valid funding source —
      // only cash or a real YEN account can pay for a top-up. An Indian account
      // here took rupees off it while the card gained yen.
      const sources = fundingSources(accounts, 'JP')
      if (!sources.includes(paymentMethod)) setPaymentMethod(null)
      goNext()
    }
  }

  const handleSelectCategory = (c) => {
    setTopUpCard(null) // a category means it's a normal expense again
    setMoveDirection(null)
    setSpecial(null)
    setCategory(c)
    goNext()
  }

  // Hands the ops over and reports whether this tap should carry on to the
  // toast and closing. False for a second tap, or for ops the write layer
  // refused outright (too many at once), which stays on screen as an error.
  const submit = (ops, label) => {
    setError('')
    let queued
    try {
      queued = save(ops, { label })
    } catch (err) {
      setError(err?.message || 'Could not save. Try again.')
      return false
    }
    if (!queued) return false
    setSaving(true)
    return true
  }

  const handleSaveWithdraw = (date) => {
    if (amountNum <= 0) {
      setError('Enter how much you took out.')
      return
    }
    if (!paymentMethod) {
      setError('Pick the account it came out of.')
      return
    }
    const ok = submit(
      [
        {
          op: 'set',
          name: 'withdrawals',
          data: {
            account: paymentMethod,
            amount: amountNum,
            country: country || 'JP',
            date,
            note: note.trim(),
          },
        },
      ],
      `${formatByCountry(amountNum, country || 'JP')} withdrawal from ${paymentMethod}`
    )
    if (!ok) return
    recordAmount(amountNum, country || 'JP')
    toast(`🏧 ${formatByCountry(amountNum, country || 'JP')} withdrawn from ${paymentMethod} → cash`)
    onSaved?.()
    onClose()
  }

  // A bonus is two true things at once: money that landed (income, so the
  // balance moves) and pure gain (profit, because none of it replaces a cost).
  // Both records are written in one commit and linked, so the Profit page and
  // your balances can never disagree about it — and deleting one from the
  // Profit page takes the income with it.
  const handleSaveBonus = (date) => {
    if (amountNum <= 0) {
      setError('Enter how much the bonus was.')
      return
    }
    if (!paymentMethod) {
      setError('Pick where it landed.')
      return
    }
    const label = note.trim() || 'Bonus'
    const ok = submit(
      [
        {
          op: 'set',
          name: 'income',
          data: {
            amount: amountNum,
            source: 'Work bonus',
            gross: null,
            net: null,
            note: `🎉 ${label}`,
            account: paymentMethod,
            country: country || 'JP',
            date,
          },
        },
        {
          op: 'set',
          name: 'windfalls',
          data: (ids) => ({
            label,
            kind: 'bonus',
            received: amountNum,
            cost: 0, // none of it was ever your money
            date,
            account: paymentMethod,
            status: 'received',
            note: '',
            incomeId: ids[0],
          }),
        },
      ],
      `${formatByCountry(amountNum, country || 'JP')} bonus`
    )
    if (!ok) return
    // Deliberately no recordAmount(): the keypad chips learn amounts you
    // repeat, and a bonus is a once-or-twice-a-year figure.
    toast(`🎉 ${formatByCountry(amountNum, country || 'JP')} bonus into ${paymentMethod} · counted as profit`)
    onSaved?.()
    onClose()
  }

  // One lump sum → one expense per line, written in a single commit so a
  // dropped connection can't log half your day.
  const handleSaveSplit = (date) => {
    const rows = splitCalcs.filter((r) => r.value > 0)
    if (rows.length === 0) {
      setError('Add at least one thing you spent it on.')
      return
    }
    if (!paymentMethod) {
      setError('Pick how you paid.')
      return
    }
    if (splitLeft < -0.01) {
      setError(
        `The lines add up to ${formatByCountry(splitTotal, country || 'JP')} — more than the ${formatByCountry(amountNum, country || 'JP')} you started with.`
      )
      return
    }
    const ok = submit(
      rows.map((r) => ({
          op: 'set',
          name: 'expenses',
          data: {
            amount: r.value,
            category: r.category || 'Other',
            country: country || 'JP',
            paymentMethod,
            store: normalizeStore(r.what),
            note: r.what.trim(),
            date,
          },
        })),
      `${formatByCountry(splitTotal, country || 'JP')} split into ${rows.length}`
    )
    if (!ok) return
    recordAmount(splitTotal, country || 'JP')
    saveLastPayment(paymentMethod, country || 'JP')
    toast(
      `✓ ${formatByCountry(splitTotal, country || 'JP')} logged as ${rows.length} spend${
        rows.length === 1 ? '' : 's'
      }${splitLeft > 0.01 ? ` · ${formatByCountry(splitLeft, country || 'JP')} still in hand` : ''}`
    )
    onSaved?.()
    onClose()
  }

  const handleSaveMove = (date) => {
    if (amountNum <= 0) {
      setError('Enter the amount.')
      return
    }
    if (!paymentMethod) {
      setError('Pick the account it moved through.')
      return
    }
    const ok = submit(
      [
        {
          op: 'set',
          name: 'accountEntries',
          data: {
            direction: moveDirection,
            account: paymentMethod,
            amount: amountNum,
            country: country || 'JP',
            reason: note.trim(),
            date,
          },
        },
      ],
      `${formatByCountry(amountNum, country || 'JP')} ${isCredit ? 'credit to' : 'debit from'} ${paymentMethod}`
    )
    if (!ok) return
    recordAmount(amountNum, country || 'JP')
    toast(
      `${isCredit ? '➕' : '➖'} ${formatByCountry(amountNum, country || 'JP')} ${
        isCredit ? 'credited to' : 'debited from'
      } ${paymentMethod}${note.trim() ? ` · ${note.trim()}` : ''}`
    )
    onSaved?.()
    onClose()
  }

  const handleSaveTopUp = (date) => {
    if (amountNum <= 0) {
      setError('Enter the top-up amount.')
      return
    }
    // paidFrom is what makes the money leave. An account balance drops;
    // 'Cash' drops the counted cash on hand. Company cards spend none of
    // your money, so nothing is deducted at all.
    const paidFrom = isCompanyCard || !paymentMethod ? null : paymentMethod
    const ok = submit(
      [
        {
          op: 'set',
          name: 'pasmoRecharges',
          data: {
            card: topUpCard,
            amount: amountNum,
            setTo: null, // this is a load, not a reconcile point
            paidFrom,
            date,
            note: note.trim(),
          },
        },
      ],
      `${formatJPY(amountNum)} top-up onto ${topUpCard}`
    )
    if (!ok) return
    recordAmount(amountNum, country || 'JP')
    toast(
      `${topUpMeta?.emoji || '💳'} ${formatJPY(amountNum)} loaded onto ${topUpCard}${
        paidFrom ? ` · out of ${paidFrom}` : ''
      }`
    )
    onSaved?.()
    onClose()
  }

  const handleSave = () => {
    const date = entryDate()
    if (!date) {
      setError('Pick the date it happened.')
      return
    }
    if (isTopUp) return handleSaveTopUp(date)
    if (isMove) return handleSaveMove(date)
    if (isWithdraw) return handleSaveWithdraw(date)
    if (isSplit) return handleSaveSplit(date)
    if (isBonus) return handleSaveBonus(date)
    if (!(parseFloat(amount) > 0)) {
      setError('Enter the amount.')
      return
    }
    // A group entry needs a group in this currency, or it would quietly save
    // as a plain expense and the group would never hear of it.
    if (whoFor === 'group' && !initial?.id && !selectedGroup) {
      setError(
        groupOptions.length === 0
          ? `None of your groups is in ${(country || 'JP') === 'IN' ? 'rupees' : 'yen'} — pick Mine, Split or Friend.`
          : 'Pick which group it goes to.'
      )
      return
    }
    // Friend/split entries need every row named and the math to add up.
    if (forFriend && !initial?.id) {
      if (friendCalcs.some((f) => !f.name.trim())) {
        setError('Every friend row needs a name (or remove the empty row).')
        return
      }
      if (friendCalcs.some((f) => f.share <= 0)) {
        setError(
          splitMode === 'percent'
            ? 'Every friend needs a percentage above 0.'
            : splitMode === 'custom'
              ? 'Every friend needs their part above 0.'
              : 'Shares came out to 0 — check the amount.'
        )
        return
      }
      // Shares can't take more than the whole bill.
      if (toUnit(sharesTotal - amountNum) > 0) {
        setError(
          `Friend parts add up to ${formatByCountry(sharesTotal, country || 'JP')} — more than the total.`
        )
        return
      }
      // "Fully for friends" means nothing is left as mine.
      if (whoFor === 'friend' && myPart !== 0) {
        setError(
          splitMode === 'percent'
            ? 'Percentages must add up to 100% when it’s fully for friends.'
            : `Friend parts must add up to the full ${formatByCountry(amountNum, country || 'JP')} when it’s fully for friends.`
        )
        return
      }
    }
    const isJourney = isRouteCategory(category)
    const payload = {
      amount: parseFloat(amount),
      category,
      country: country || 'JP',
      paymentMethod,
      store: normalizeStore(store),
      // Optional, additive, and only meaningful for a journey. Written as ''
      // rather than omitted so editing a record can clear them.
      fromPlace: isJourney ? normalizePlace(fromPlace) : '',
      toPlace: isJourney ? normalizePlace(toPlace) : '',
      note,
      date,
      // On a trip, almost everything you spend IS trip spending. Asking every
      // time would be noise, and relying on you to remember would make the
      // total wrong in the direction that matters — a forgotten tag silently
      // under-reports what the journey cost. So a running trip claims it, and
      // it can be untagged on the Trips page if it does not belong.
      //
      // Editing keeps whatever the record already says: a correction to an
      // old expense must not sweep it into today's holiday.
      ...(initial?.id ? {} : onTrip ? { tripId: onTrip.id } : {}),
      // Saving a Shortcut entry from the full form means it has been looked
      // at, so its "set the category" mark goes.
      ...(initial?.id && initial?.needsCategory ? { needsCategory: false, paymentUnmatched: false } : {}),
    }
    let ops
    if (initial?.id) {
      // ONE commit when the expense mirrors a group entry.
      //
      // These were two awaits, so a failure between them left the personal
      // expense and the group's split maths disagreeing about the same
      // purchase — and the group is where someone else's share is computed,
      // so the disagreement is about what a person owes. The create path
      // below already commits both sides together; an edit must too.
      ops = mirrorEditOps({
        expenseId: initial.id,
        groupEntryId: initial.groupEntryId,
        payload,
        item: note.trim() || payload.store || category || 'Expense',
      })
    } else {
      if (forFriend) payload.friend = friendCalcs.map((f) => f.name.trim()).join(', ')
      // One Friend-ledger row per friend, so each person's debt and
      // profit/loss is tracked separately in the Friends tab.
      // cost = their slice of this expense; paid = same (that money already
      // left your pocket as this expense).
      const friendRow = (f, expenseId) => ({
        // A loan has no shop and usually no note, so without this it would be
        // filed in the Friend ledger under its category — a row called
        // "Other" that says nothing about what the money was.
        item: note.trim() || payload.store || (isLoan ? 'Money lent' : category) || 'Expense',
        store: payload.store,
        friend: f.name.trim(),
        country: payload.country,
        cost: f.share,
        paid: f.share, // already paid — it went out as this expense
        due: f.due, // what they promised to give back
        received: 0, // nothing collected yet
        date: payload.date,
        note: payload.store
          ? `From expense · ${category} · ${payload.store}`
          : `From expense · ${category}`,
        expenseId, // link back to the expense record
      })
      if (whoFor === 'group' && selectedGroup) {
        // Mirror into the group ledger: you fronted the full amount, the
        // group splits it equally. ONE atomic commit creates both sides
        // pre-linked — a dropped connection can't leave a half-pair.
        ops = [
          { op: 'set', name: 'expenses', data: (ids) => ({ ...payload, groupEntryId: ids[1] }) },
          {
            op: 'set',
            name: 'groupExpenses',
            data: (ids) => ({
              groupId: selectedGroup.id,
              type: 'expense',
              item: note.trim() || payload.store || category || 'Expense',
              amount: payload.amount,
              paidBy: groupOwner(selectedGroup) || '',
              category,
              store: payload.store,
              paymentMethod, // kept on the group copy so edits there don't lose it
              date: payload.date,
              note: '',
              items: [],
              billImage: null,
              expenseId: ids[0],
            }),
          },
        ]
      } else if (forFriend) {
        // ONE atomic commit for the expense and every friend row it creates.
        // Writing the expense first and then looping meant a failure partway
        // through left some friends recorded and not others — and reported
        // "Could not save" for an expense that was already saved, so tapping
        // the button again logged it a second time.
        ops = [
          { op: 'set', name: 'expenses', data: payload },
          ...friendCalcs.map((f) => ({
            op: 'set',
            name: 'friendPurchases',
            data: (created) => friendRow(f, created[0]),
          })),
        ]
      } else {
        ops = [{ op: 'set', name: 'expenses', data: payload }]
      }
    }
    const ok = submit(
      ops,
      `${formatByCountry(payload.amount, payload.country)} · ${category}${payload.store ? ` · ${payload.store}` : ''}`
    )
    if (!ok) return
    if (!initial?.id) {
      recordAmount(payload.amount, payload.country)
    }
    saveLastPayment(paymentMethod, payload.country)
    // Learn the shop on edits too — that's often where a typo gets fixed.
    recordStore(payload.store, {
      category: payload.category,
      paymentMethod,
      // Only ever consulted for cash, which cannot say by itself — see
      // storeMemory. Every other method carries its own currency.
      country: payload.country,
    })
    // Learn the stops, so the usual ones become one-tap chips next time.
    recordPlaces(payload.fromPlace, payload.toPlace)
    toast(
      forFriend && !initial?.id
        ? `✓ Saved · ${friendCalcs.length === 1 ? friendCalcs[0].name.trim() : `${friendCalcs.length} friends`} added to Friend ledger`
        : whoFor === 'group' && !initial?.id && selectedGroup
          ? `✓ ${formatByCountry(payload.amount, payload.country)} saved · added to 🏠 ${selectedGroup.name}`
          : `✓ ${formatByCountry(payload.amount, payload.country)} · ${category}${payload.store ? ` · 🏪 ${payload.store}` : ''} saved`
    )
    onSaved?.()
    onClose()
  }

  return {
    groups,
    groupOptions,
    stepIndex,
    setStepIndex,
    amount,
    setAmount,
    category,
    paymentMethod,
    setPaymentMethod,
    country,
    setCountry,
    note,
    setNote,
    receiptLines,
    store,
    setStore,
    storeSuggestions,
    fromPlace,
    setFromPlace,
    toPlace,
    setToPlace,
    placeSuggestions,
    dateStr,
    setDateStr,
    saving,
    error,
    topUpCard,
    isTopUp,
    topUpMeta,
    isCompanyCard,
    selfFundedCards,
    moveDirection,
    isMove,
    isCredit,
    isWithdraw,
    isSplit,
    isBonus,
    isExpense,
    splitRows,
    setSplitRows,
    whoFor,
    setWhoFor,
    forFriend,
    setGroupId,
    selectedGroup,
    splitMode,
    setSplitMode,
    friends,
    amountNum,
    splitCalcs,
    splitTotal,
    splitLeft,
    setSplitField,
    friendCalcs,
    sharesTotal,
    duesTotal,
    myPart,
    setFriendField,
    addFriendRow,
    removeFriendRow,
    step,
    accounts,
    goNext,
    goBack,
    applyReceipt,
    handleSelectPayment,
    handleSelectSpecial,
    handleSelectMove,
    handleSelectTopUp,
    handleSelectCategory,
    handleSave
  }
}
