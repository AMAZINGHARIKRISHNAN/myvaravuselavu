// Shared-group split math (Splitwise-style), used by the Groups page.
//
// A group is a set of members (e.g. you + your roommate in Kitakyushu) who
// buy things for the household. Every expense is split EQUALLY between the
// members who were living there on its date, no matter who paid. Entries come
// in two types:
//   expense    — {amount, paidBy}: paidBy fronted the money, everyone present
//                owes an equal share of it
//   settlement — {amount, paidBy, to}: paidBy handed cash to `to` to square
//                up, so it shifts balances without being new spending
//
// A group may carry `joinedOn: { [member]: 'YYYY-MM-DD' }` — the day a member
// was added after the group already existed. A member with no date has been
// there from the start.

// A date as 'YYYY-MM-DD' in LOCAL time, the shape join dates are stored in, so
// the two compare as plain strings. Accepts Timestamps, Dates and that string.
export function dayKey(value) {
  if (!value) return null
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const d = typeof value.toDate === 'function' ? value.toDate() : value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return null
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

// Who shares ONE expense.
//   1. An explicit split stored on the entry (`splitAmong`: names) wins.
//   2. Otherwise every member who had joined by the expense's date — a new
//      roommate does not owe part of what was bought before they moved in.
//   3. If that leaves nobody (an entry dated before every join date), all
//      current members share it rather than the money vanishing.
export function sharersOf(entry, members = [], joinedOn = {}) {
  const explicit = Array.isArray(entry?.splitAmong) ? entry.splitAmong.filter(Boolean) : []
  if (explicit.length) return [...new Set(explicit)]
  const day = dayKey(entry?.date)
  const present = members.filter((m) => {
    const joined = dayKey(joinedOn?.[m])
    return !joined || !day || joined <= day
  })
  return present.length ? present : members
}

// The join dates to store after the member list is edited.
//   rows     — [{ name, original, joined? }] as the group form holds them
//   previous — the group's current joinedOn map
//   existing — false for a brand-new group: everyone in it is there from the start
// Kept members keep their date (following a rename); a member added to an
// existing group joins on their row's date, or today.
export function joinDatesFor(rows = [], previous = {}, { existing = true, today = new Date() } = {}) {
  const out = {}
  for (const r of rows) {
    const name = (r.name || '').trim()
    if (!name) continue
    if (r.original) {
      const kept = dayKey(previous?.[r.original])
      if (kept) out[name] = kept
    } else if (existing) {
      out[name] = dayKey(r.joined) || dayKey(today)
    }
  }
  return out
}

// Which group member is the account owner (whose payments are real cash out
// of this app's books). Explicit `owner` wins; otherwise any member named
// "Amazing" is the owner (that's the user's own handle everywhere in this
// app); otherwise the first member.
export function groupOwner(group) {
  if (!group) return undefined
  return (
    group.owner ||
    (group.members || []).find((m) => /amazing/i.test(m)) ||
    group.members?.[0]
  )
}

// Per-member rollup:
//   paid  — cash this member fronted on expenses
//   share — what this member's equal split of all spending comes to
//   net   — paid − share, adjusted by settlements:
//           net > 0 → the group owes them, net < 0 → they owe the group
// A group is a CLOSED SYSTEM: every member's net must sum to zero. Money only
// moves between the people in it, so if the balances do not cancel out, the
// settle-up figures built on them are wrong.
//
// That invariant used to break the moment an entry named someone who is not a
// current member — a renamed member whose history was not remapped, or one
// removed from the group after paying for things. Their credit was silently
// dropped while everyone was still charged a share, so the group quietly lost
// the whole amount and every suggested transfer was off by it.
//
// Such a payer is now kept in the report and marked `external`. They are still
// owed what they put in, which is the truth, and being visible is what lets it
// be corrected. They take no SHARE of the spending, because they are not one
// of the people the household is being split between.
//
// Each expense is shared by sharersOf() — the members present on its date, or
// an explicit split — so the share column is no longer simply total ÷ members.
export function computeGroupReport(members, entries, joinedOn = {}) {
  const stats = {}
  const roster = new Set(members)
  const ensure = (name) => {
    if (!name) return null
    if (!stats[name]) {
      stats[name] = { paid: 0, share: 0, net: 0 }
      // Flagged only when it IS one — a current member carries no marker, so
      // the ordinary shape of a row is unchanged.
      if (!roster.has(name)) stats[name].external = true
    }
    return stats[name]
  }
  for (const m of members) ensure(m)
  let total = 0

  for (const e of entries) {
    const amount = e.amount || 0
    if (e.type === 'settlement') {
      // Cash changed hands: the giver's debt shrinks, the receiver's
      // credit shrinks. No new spending happened.
      const giver = ensure(e.paidBy)
      const taker = ensure(e.to)
      if (giver) giver.net += amount
      if (taker) taker.net -= amount
      continue
    }
    total += amount
    const sharers = sharersOf(e, members, joinedOn)
    const share = sharers.length > 0 ? amount / sharers.length : 0
    const payer = ensure(e.paidBy)
    if (payer) {
      payer.paid += amount
      payer.net += amount
    }
    for (const m of sharers) {
      const s = ensure(m)
      s.share += share
      s.net -= share
    }
  }

  return { total, members: stats }
}

// Balances within a yen/rupee of zero count as settled — equal splits of odd
// amounts leave fractional crumbs that no one is going to hand over in cash.
const EPSILON = 0.99

// Chronological explanation of ONE member's balance — the "calculation log"
// behind the pending amount. Each row is an entry that moved their balance:
//   delta   — how this entry changed their net (+ = group owes them more,
//             − = they owe more), running — balance after this entry.
// Alternating purchases visibly tally against each other here: your buy
// pushes the running number one way, their buy pulls it back.
export function balanceLog(members, entries, person, joinedOn = {}) {
  const time = (e) => {
    const d = e.date
    if (!d) return 0
    return typeof d.toDate === 'function' ? d.toDate().getTime() : new Date(d).getTime()
  }
  const sorted = [...entries].sort((a, b) => time(a) - time(b))

  let running = 0
  const rows = []
  for (const e of sorted) {
    const amount = e.amount || 0
    let delta = 0
    if (e.type === 'settlement') {
      if (e.paidBy === person) delta += amount
      if (e.to === person) delta -= amount
    } else {
      if (e.paidBy === person) delta += amount
      // Their equal share — only of expenses they were there for.
      const sharers = sharersOf(e, members, joinedOn)
      if (sharers.includes(person)) delta -= amount / sharers.length
    }
    if (delta === 0) continue // e.g. a settlement between two other members
    running += delta
    rows.push({ entry: e, delta, running })
  }
  return rows
}

// Turns the report's net balances into the shortest list of "X gives Y ¥n"
// transfers that squares everyone up. Greedy largest-debtor → largest-creditor
// matching, which for two people is simply "whoever owes pays the other".
export function settleSuggestions(report) {
  const creditors = []
  const debtors = []
  for (const [name, s] of Object.entries(report.members)) {
    if (s.net > EPSILON) creditors.push({ name, amount: s.net })
    else if (s.net < -EPSILON) debtors.push({ name, amount: -s.net })
  }
  creditors.sort((a, b) => b.amount - a.amount)
  debtors.sort((a, b) => b.amount - a.amount)

  const transfers = []
  let ci = 0
  for (const d of debtors) {
    let remaining = d.amount
    while (remaining > EPSILON && ci < creditors.length) {
      const c = creditors[ci]
      const pay = Math.min(remaining, c.amount)
      transfers.push({ from: d.name, to: c.name, amount: Math.round(pay) })
      remaining -= pay
      c.amount -= pay
      if (c.amount <= EPSILON) ci += 1
    }
  }
  return transfers
}

// Editing an expense that is mirrored into a group ledger, as ONE op list.
//
// These were two separate awaits: update the expense, then update the group
// copy. A failure between them left the two disagreeing about the same
// purchase — and the group ledger is where somebody else's share is computed,
// so the disagreement was about what a person owes.
//
// Returning a list rather than performing the writes is what makes the
// guarantee testable: one list is one commitOps call, and commitOps is
// all-or-nothing (see firestore.test.js). The create path has always worked
// this way; the edit path now matches it.
export function mirrorEditOps({ expenseId, groupEntryId, payload, item }) {
  if (!expenseId) return []
  return [
    { op: 'update', name: 'expenses', id: expenseId, data: payload },
    // Only the fields the group's split maths actually reads. Copying the
    // whole expense would drag payment method and country into a ledger that
    // has no use for them.
    ...(groupEntryId
      ? [
          {
            op: 'update',
            name: 'groupExpenses',
            id: groupEntryId,
            data: {
              amount: payload.amount,
              item,
              store: payload.store,
              date: payload.date,
            },
          },
        ]
      : []),
  ]
}
