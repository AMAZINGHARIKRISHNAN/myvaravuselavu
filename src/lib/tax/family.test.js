import { describe, expect, it } from 'vitest'
import { ageOnDec31, claimStatus, monthsLeft, personRule, sentFor, suggestedMonthly, transferCount } from './family'
import { rulesFor } from './rules'

// Made-up people and transfers.
const rules = rulesFor(2026)
const jst = (iso) => new Date(`${iso}+09:00`)

const fullDocs = { relationship: 'f-rel', translation: 'f-tr' }
const person = (over = {}) => ({ id: 'dad', relation: 'father', nickname: 'Appa', birth: '1966-05-05', incomeUnderLimit: { 2026: true }, docs: fullDocs, ...over })
const checks = { myName: true, receiverName: true, date: true, amount: true }
const sent = (over = {}) => ({
  id: `t${Math.random()}`,
  taxPersonId: 'dad',
  route: 'direct',
  date: jst('2026-06-10T10:00:00'),
  amountSent: 100_000,
  fee: 0,
  receiptFileId: 'f-r',
  receiptChecks: checks,
  ...over,
})

describe('age on December 31', () => {
  it.each([
    ['1997-06-15', 29],
    ['1996-12-31', 30],
    ['1957-03-01', 69],
    ['1956-12-31', 70],
    ['2011-01-02', 15],
  ])('born %s is %i on 31 Dec 2026', (birth, age) => {
    expect(ageOnDec31(birth, 2026)).toBe(age)
  })

  it('counts a January 1 birthday as reached the day before', () => {
    expect(ageOnDec31('1997-01-01', 2026)).toBe(30)
    expect(ageOnDec31('1997-01-02', 2026)).toBe(29)
  })

  it('gives null for no date or a date after the year', () => {
    expect(ageOnDec31('', 2026)).toBeNull()
    expect(ageOnDec31('2027-03-01', 2026)).toBeNull()
  })
})

describe('which rule applies', () => {
  it.each([
    ['1997-05-05', 29, 'proof', null],
    ['1996-05-05', 30, 'support', 380_000],
    ['1957-05-05', 69, 'support', 380_000],
    ['1956-05-05', 70, 'proof', null],
  ])('born %s (age %i) -> %s', (birth, age, band, target) => {
    const r = personRule(person({ birth }), 2026, rules)
    expect(r.age).toBe(age)
    expect(r.band).toBe(band)
    expect(r.target).toBe(target)
  })

  it('makes 19 to 22 a specific dependent and 70+ elderly', () => {
    expect(personRule(person({ relation: 'sister', birth: '2007-03-03' }), 2026, rules).kind).toBe('specific')
    expect(personRule(person({ birth: '1950-03-03' }), 2026, rules).kind).toBe('elderly')
  })

  it('needs only proof for a 30-69 student or person with a disability', () => {
    expect(personRule(person({ exception: 'student' }), 2026, rules).band).toBe('proof')
    expect(personRule(person({ exception: 'disability' }), 2026, rules).band).toBe('proof')
  })

  it('records a child under 16 for resident tax only', () => {
    expect(personRule(person({ relation: 'child', birth: '2012-08-08' }), 2026, rules).band).toBe('under16')
  })
})

describe('which transfers count', () => {
  it('counts 380,000 but not 379,999', () => {
    const short = claimStatus(person(), [sent({ amountSent: 379_999 })], 2026, rules, { today: jst('2026-11-01T12:00:00') })
    expect(short.status).toBe('action')
    expect(short.missing).toContain('Send ¥1 more by December 31')
    const enough = claimStatus(person(), [sent({ amountSent: 380_000 })], 2026, rules, { today: jst('2026-11-01T12:00:00') })
    expect(enough.status).toBe('ready')
  })

  it('counts a transfer in the year it was sent, not received', () => {
    const t = sent({ date: jst('2026-12-31T20:00:00'), receivedOn: '2027-01-02' })
    expect(transferCount(t, 'dad', 2026).amount).toBe(100_000)
    expect(transferCount(t, 'dad', 2027).counts).toBe(false)
  })

  it('uses the Japan date, whatever the phone says', () => {
    // 01:00 on January 1 in Japan is still December 31 in UTC.
    const t = sent({ date: new Date('2026-12-31T16:00:00Z') })
    expect(transferCount(t, 'dad', 2027).counts).toBe(true)
    expect(transferCount(t, 'dad', 2026).counts).toBe(false)
  })

  it('does not count an NRE transfer until the tax office confirms it', () => {
    const t = sent({ route: 'nre' })
    expect(transferCount(t, 'dad', 2026)).toMatchObject({ counts: false, reason: expect.stringMatching(/confirm with the tax office/i) })
    expect(transferCount({ ...t, taxOfficeConfirmed: { on: '2026-12-01', note: 'Asked in person' } }, 'dad', 2026).counts).toBe(true)
  })

  it('adds nothing to the mother for a transfer to the father', () => {
    const transfers = [sent({ amountSent: 400_000 })]
    expect(sentFor('mum', transfers, 2026).total).toBe(0)
    expect(sentFor('dad', transfers, 2026).total).toBe(400_000)
  })

  it('does not count money that did not leave Japan in yen', () => {
    expect(transferCount(sent({ notFromJapan: true }), 'dad', 2026).reason).toMatch(/not sent from japan/i)
  })

  it('does not count a transfer marked as not family support', () => {
    const c = transferCount(sent({ taxIgnore: true }), 'dad', 2026)
    expect(c.counts).toBe(false)
    expect(c.reason).toMatch(/not family support/i)
  })

  it('never counts cash, a missing route, or a plan', () => {
    expect(transferCount(sent({ route: 'cash' }), 'dad', 2026).counts).toBe(false)
    expect(transferCount(sent({ route: undefined }), 'dad', 2026).reason).toMatch(/route not set/i)
    expect(transferCount(sent({ planned: true }), 'dad', 2026).counts).toBe(false)
  })

  it('warns about a joint account and does not count it unconfirmed', () => {
    expect(transferCount(sent({ route: 'joint' }), 'dad', 2026).reason).toMatch(/does not show who received/i)
  })

  it('leaves the fee out unless the receipt shows it', () => {
    expect(transferCount(sent({ amountSent: 101_500, fee: 1_500 }), 'dad', 2026).amount).toBe(100_000)
    expect(transferCount(sent({ amountSent: 101_500, fee: 1_500, feeOnReceipt: true }), 'dad', 2026).amount).toBe(101_500)
  })
})

describe('claim status', () => {
  const today = jst('2026-10-15T12:00:00')

  it('lists exactly what is missing', () => {
    const r = claimStatus(
      person({ incomeUnderLimit: {}, docs: { relationship: null, translation: null } }),
      [sent({ receiptFileId: null, receiptChecks: { myName: true } })],
      2026,
      rules,
      { today }
    )
    expect(r.status).toBe('action')
    expect(r.missing).toEqual([
      'Send ¥280,000 more by December 31',
      'Attach the relationship proof',
      'Attach the receipt for the 2026-06-10 transfer',
      "Check the receipt shows your name, the receiver's name, the date and the amount",
      'Attach the Japanese translation',
      "Confirm Appa's income is ¥620,000 or less",
    ])
  })

  it('suggests a monthly amount for the months left', () => {
    const r = claimStatus(person(), [sent()], 2026, rules, { today })
    expect(r.remaining).toBe(280_000)
    expect(monthsLeft(2026, today)).toBe(3)
    expect(r.monthly).toBe(94_000)
    expect(suggestedMonthly(100_000, 3)).toBe(34_000)
  })

  it('starts a new year with the income tick off', () => {
    const p = person({ incomeUnderLimit: { 2026: true } })
    const next = claimStatus(p, [], 2027, rules, { today: jst('2027-02-01T09:00:00') })
    expect(next.missing.join(' ')).toMatch(/confirm appa's income/i)
    const same = claimStatus(p, [], 2026, rules, { today: jst('2026-02-01T09:00:00') })
    expect(same.missing.join(' ')).not.toMatch(/income/i)
  })

  it('says do not claim when the year ended short', () => {
    const r = claimStatus(person(), [sent()], 2026, rules, { today: jst('2027-01-05T09:00:00') })
    expect(r.status).toBe('no')
  })

  it('needs one proof, not an amount, at 16 to 29', () => {
    const sister = person({ id: 'sis', relation: 'sister', nickname: 'Sis', birth: '2006-02-02' })
    expect(claimStatus(sister, [], 2026, rules, { today }).missing).toContain('Attach one proof: a remittance receipt')
    expect(claimStatus(sister, [sent({ taxPersonId: 'sis', amountSent: 10_000 })], 2026, rules, { today }).status).toBe('ready')
  })

  it('asks for a date of birth before anything else', () => {
    expect(claimStatus(person({ birth: null }), [], 2026, rules, { today }).missing).toEqual(["Add Appa's date of birth"])
  })
})
