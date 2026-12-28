import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { scryptSync } from 'node:crypto';

let state;
mock.module('../netlify/lib/db.mjs', {
  exports: {
    getSetting: async key => key === 'accounts-v1' ? structuredClone(state) : null,
    transact: async (key, operation) => {
      assert.equal(key, 'accounts-v1');
      const outcome = operation(structuredClone(state));
      if (outcome.value !== undefined) state = outcome.value;
      return outcome.result;
    }
  }
});
const { recoverOwner } = await import('../netlify/lib/accounts.mjs');
const uid = '00000000-0000-4000-8000-000000000001';
const issuer = 'https://example.supabase.co/auth/v1';
const email = 'owner@example.invalid';
const token = 'simulated-provider-proof-not-a-real-token';
const secret = 'fixture-new-owner-password-2';
function fixture(session = '00000000-0000-4000-8000-000000000003') {
  state = {
    users: {
      admin1: { username: 'admin1', role: 'admin', staffId: 'original-admin', hash: 'old-a', salt: 'old-a', sessions: { old: 1 } },
      superadmin: { username: 'superadmin', role: 'superadmin', staffId: 'original-owner', hash: 'old-b', salt: 'old-b', sessions: { old: 1 } },
      employee1: { username: 'employee1', role: 'employee', staffId: 'unchanged', sessions: { old: 1 } }
    },
    audit: [], unrelated: { test: true }
  };
  return link(session);
}
function link(session) {
  const now = Math.floor(Date.now() / 1000);
  const user = { id: uid, email, email_confirmed_at: '2020-01-01T00:00:00Z' };
  const claims = { sub: uid, email, iss: issuer, aud: 'authenticated', role: 'authenticated', is_anonymous: false,
    session_id: session, exp: now + 60, iat: now - 10, amr: [{ method: 'otp', timestamp: now - 10 }] };
  const auth = {
    async getUser(proof) { assert.equal(proof, token); return { data: { user } }; },
    async getClaims(proof) { assert.equal(proof, token); return { data: { claims } }; }
  };
  return { auth, claims, user };
}
const execute = (f, value = secret) => recoverOwner(f.auth, token, { email, issuer }, value);

test('the emailed link resets only Superadmin, signs it out and is recorded', async () => {
  const f = fixture();
  const before = structuredClone(state);
  assert.equal(await execute(f), true);
  const updated = state.users.superadmin;
  assert.equal(updated.role, 'superadmin');
  assert.equal(updated.staffId, 'original-owner');
  assert.notEqual(updated.salt, before.users.superadmin.salt);
  assert.equal(updated.hash, scryptSync(secret, updated.salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }).toString('hex'));
  assert.deepEqual(updated.sessions, {});
  assert.deepEqual(state.users.admin1, before.users.admin1);
  assert.deepEqual(state.users.employee1, before.users.employee1);
  assert.deepEqual(state.unrelated, before.unrelated);
  assert.deepEqual(state.audit.map(({ actor, action, target }) => [actor, action, target]), [['Forgot password email', 'Reset password', 'superadmin']]);
});

test('each emailed link works once, and a new link works again', async () => {
  const f = fixture();
  assert.equal(await execute(f), true);
  const after = structuredClone(state);
  assert.equal(await execute(f, 'another-fixture-password-3'), false, 'replay must be denied');
  assert.deepEqual(state, after);
  assert.equal(await execute(link('00000000-0000-4000-8000-000000000004'), 'another-fixture-password-3'), true);
  assert.equal(state.usedRecoveryGrants.length, 2);
});

test('a short password or an unproven request changes nothing', async () => {
  const f = fixture();
  const before = structuredClone(state);
  assert.equal(await execute(f, 'short'), false);
  assert.equal(await execute(f, 'x'.repeat(129)), false);
  f.claims.amr = [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) }];
  assert.equal(await execute(f), false);
  f.user.email = 'other@example.invalid';
  assert.equal(await execute(f), false);
  assert.deepEqual(state, before);
});

test('recovery cannot create a missing Superadmin or promote another account', async () => {
  const f = fixture();
  state.users.superadmin.role = 'employee';
  let before = structuredClone(state);
  assert.equal(await execute(f), false);
  assert.deepEqual(state, before);
  delete state.users.superadmin;
  before = structuredClone(state);
  assert.equal(await execute(f), false);
  assert.deepEqual(state, before);
});
