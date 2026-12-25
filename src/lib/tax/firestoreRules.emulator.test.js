import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { TAX_COLLECTIONS } from './taxModel'

// The real firestore.rules, loaded into the local Firestore emulator. Runs only
// when FIRESTORE_EMULATOR_HOST is set, for example:
//   npx firebase emulators:start --only firestore --project demo-varavu
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npx vitest run src/lib/tax/firestoreRules.emulator.test.js
// Tokens are the emulator's unsigned test tokens. No real account is used.

const HOST = process.env.FIRESTORE_EMULATOR_HOST
const PROJECT = 'demo-varavu-rules'
const ROOT = `projects/${PROJECT}/databases/(default)/documents`
const OWNER = 'owner-uid'
const OTHER = 'someone-else-uid'

const b64url = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
function token(uid) {
  const now = Math.floor(Date.now() / 1000)
  return `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url({
    iss: `https://securetoken.google.com/${PROJECT}`,
    aud: PROJECT,
    sub: uid,
    user_id: uid,
    iat: now,
    auth_time: now,
    exp: now + 3600,
    firebase: { sign_in_provider: 'password', identities: {} },
  })}.`
}

const call = (path, { method = 'GET', as = null, body } = {}) =>
  fetch(`http://${HOST}/v1/${ROOT}/${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(as ? { Authorization: `Bearer ${token(as)}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })

const doc = { fields: { sealed: { mapValue: { fields: { v: { integerValue: '1' }, iv: { stringValue: 'aXY=' }, ct: { stringValue: 'Y3Q=' } } } } } }

describe.skipIf(!HOST)('security rules for tax data (emulator)', () => {
  beforeAll(async () => {
    const content = readFileSync(new URL('../../../firestore.rules', import.meta.url), 'utf8')
    const res = await fetch(`http://${HOST}/emulator/v1/projects/${PROJECT}:securityRules`, {
      method: 'PUT',
      body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content }] } }),
    })
    expect(res.ok).toBe(true)
    await fetch(`http://${HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' })
  })

  for (const name of [...TAX_COLLECTIONS, 'transfers']) {
    describe(name, () => {
      const path = `users/${OWNER}/${name}/doc1`

      it('lets the owner write, read and list', async () => {
        expect((await call(path, { method: 'PATCH', as: OWNER, body: doc })).status).toBe(200)
        expect((await call(path, { as: OWNER })).status).toBe(200)
        expect((await call(`users/${OWNER}/${name}`, { as: OWNER })).status).toBe(200)
      })

      it('refuses another signed-in user', async () => {
        expect((await call(path, { as: OTHER })).status).toBe(403)
        expect((await call(`users/${OWNER}/${name}`, { as: OTHER })).status).toBe(403)
        expect((await call(path, { method: 'PATCH', as: OTHER, body: doc })).status).toBe(403)
        expect((await call(`users/${OWNER}/${name}/new-one`, { method: 'PATCH', as: OTHER, body: doc })).status).toBe(403)
        expect((await call(path, { method: 'DELETE', as: OTHER })).status).toBe(403)
      })

      it('refuses a logged-out request', async () => {
        expect((await call(path)).status).toBe(403)
        expect((await call(`users/${OWNER}/${name}`)).status).toBe(403)
        expect((await call(path, { method: 'PATCH', body: doc })).status).toBe(403)
        expect((await call(path, { method: 'DELETE' })).status).toBe(403)
      })

      it('still has the owner copy afterwards', async () => {
        const res = await call(path, { as: OWNER })
        expect((await res.json()).fields.sealed.mapValue.fields.ct.stringValue).toBe('Y3Q=')
      })
    })
  }
})
