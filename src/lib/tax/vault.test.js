import { describe, expect, it, vi } from 'vitest'
import {
  KDF_ITERATIONS,
  WrongPassphraseError,
  changePassphrase,
  createVault,
  fromBase64,
  open,
  passphraseProblem,
  passphraseProblemWithPin,
  seal,
  toBase64,
  unlockVault,
} from './vault'

// Made-up secrets only.
const PASS = 'correct horse battery 42'
const NUMBER = '987654321012'

describe('the vault', { timeout: 30_000 }, () => {
  it('derives its key with PBKDF2-SHA-256, 600,000 rounds and a random salt', async () => {
    const a = await createVault(PASS)
    const b = await createVault(PASS)
    expect(a.meta).toMatchObject({ v: 1, kdf: 'PBKDF2-SHA-256', iterations: 600_000, cipher: 'AES-256-GCM' })
    expect(KDF_ITERATIONS).toBeGreaterThanOrEqual(600_000)
    expect(fromBase64(a.meta.salt)).toHaveLength(16)
    expect(a.meta.salt).not.toBe(b.meta.salt)
    expect(a.meta.wrappedKey).not.toBe(b.meta.wrappedKey)
  })

  it('refuses fewer rounds', async () => {
    await expect(createVault(PASS, { iterations: 100_000 })).rejects.toThrow(/600000/)
  })

  it('seals and opens a value, with a new IV every time', async () => {
    const { key } = await createVault(PASS)
    const one = await seal(key, { number: NUMBER }, 'taxPeople.bank')
    const two = await seal(key, { number: NUMBER }, 'taxPeople.bank')
    expect(fromBase64(one.iv)).toHaveLength(12)
    expect(one.iv).not.toBe(two.iv)
    expect(one.ct).not.toBe(two.ct)
    expect(JSON.stringify(one)).not.toContain(NUMBER)
    expect(JSON.stringify(one)).not.toContain(toBase64(new TextEncoder().encode(NUMBER)))
    expect(await open(key, one, 'taxPeople.bank')).toEqual({ number: NUMBER })
  })

  it('will not open a value moved to another field', async () => {
    const { key } = await createVault(PASS)
    const sealed = await seal(key, { number: NUMBER }, 'taxPeople.bank')
    await expect(open(key, sealed, 'taxPeople.birth')).rejects.toThrow(/could not decrypt/i)
  })

  it('opens with the right passphrase only', async () => {
    const { meta, key } = await createVault(PASS)
    const sealed = await seal(key, 'hello', 'x')
    const again = await unlockVault(meta, PASS)
    expect(await open(again, sealed, 'x')).toBe('hello')
    await expect(unlockVault(meta, 'wrong passphrase 123')).rejects.toBeInstanceOf(WrongPassphraseError)
  })

  it('keeps the open key unexportable', async () => {
    const { key } = await createVault(PASS)
    expect(key.extractable).toBe(false)
    await expect(crypto.subtle.exportKey('raw', key)).rejects.toThrow()
  })

  it('changes the passphrase without re-encrypting anything', async () => {
    const { meta, key } = await createVault(PASS)
    const sealed = await seal(key, { number: NUMBER }, 'taxPeople.bank')
    const next = await changePassphrase(meta, PASS, 'a brand new pass phrase 7')
    expect(next.wrappedKey).not.toBe(meta.wrappedKey)
    expect(next.salt).not.toBe(meta.salt)
    const reopened = await unlockVault(next, 'a brand new pass phrase 7')
    expect(await open(reopened, sealed, 'taxPeople.bank')).toEqual({ number: NUMBER })
    await expect(unlockVault(next, PASS)).rejects.toBeInstanceOf(WrongPassphraseError)
  })
})

describe('passphrase rules', () => {
  it.each([
    ['short1A!', /12 characters/],
    ['aaaaaaaaaaaaaaaa', /repeat/],
    ['123456789012345', /only numbers/],
    ['mypassword12A!', /common words/],
    ['onlysmallwords', /mix/i],
  ])('refuses %s', (p, why) => {
    expect(passphraseProblem(p)).toMatch(why)
  })

  it.each(['Rain-on-Tuesday7', 'four little words in a row', 'Kq9#mP2$vL8x'])('accepts %s', (p) => {
    expect(passphraseProblem(p)).toBeNull()
  })

  it('refuses the app PIN, even a long one', async () => {
    const isPin = vi.fn(async (p) => p === 'Rain-on-Tuesday7')
    expect(await passphraseProblemWithPin('Rain-on-Tuesday7', { isPin })).toMatch(/different from your app PIN/)
    expect(await passphraseProblemWithPin('four little words in a row', { isPin })).toBeNull()
  })
})
