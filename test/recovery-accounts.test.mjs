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
const { recoverOwnerAccounts } = await import('../netlify/lib/accounts.mjs');
const uid = '00000000-0000-4000-8000-000000000001';
const grantId = '00000000-0000-4000-8000-000000000002';
const issuer = 'https://example.supabase.co/auth/v1';
const email = 'owner@example.invalid';
const token = 'simulated-provider-proof-not-a-real-token';
const passwords = { admin1:'fixture-new-primary-password-1', superadmin:'fixture-new-owner-password-2' };
function fixture() {
  state = {
    users:{
      admin1:{username:'admin1',role:'admin',staffId:'original-admin',hash:'old-a',salt:'old-a',sessions:{old:1}},
      superadmin:{username:'superadmin',role:'superadmin',staffId:'original-owner',hash:'old-b',salt:'old-b',sessions:{old:1}},
      employee1:{username:'employee1',role:'employee',staffId:'unchanged',sessions:{old:1}}
    },
    audit:[], unrelated:{test:true}
  };
  const now = Math.floor(Date.now()/1000);
  const policy = { enabled:true, userId:uid, grantId, email, issuer, expiresAt:now+900 };
  const user = { id:uid,email,email_confirmed_at:'2020-01-01T00:00:00Z',
    factors:[{factor_type:'totp',status:'verified'}] };
  const claims = {sub:uid,email,iss:issuer,aud:'authenticated',role:'authenticated',
    is_anonymous:false,aal:'aal2',session_id:'00000000-0000-4000-8000-000000000003',
    exp:now+60,iat:now-10,amr:[{method:'totp',timestamp:now-10}]};
  const auth = {
    async getUser(proof) { assert.equal(proof,token); return {data:{user}}; },
    async getClaims(proof) { assert.equal(proof,token); return {data:{claims}}; }
  };
  return { auth, policy, user, claims };
}
const execute = (f, values = passwords) => recoverOwnerAccounts(f.auth, token, f.policy, values);

test('recovery is denied without matching owner identity and MFA, without touching account state', async () => {
  const f=fixture();
  const before=structuredClone(state);
  f.claims.aal='aal1';
  assert.equal(await execute(f),false);
  assert.deepEqual(state,before);
});

test('short or identical passwords cannot trigger account changes', async () => {
  const f=fixture();
  const before=structuredClone(state);
  assert.equal(await execute(f,{admin1:'short',superadmin:passwords.superadmin}),false);
  assert.equal(await execute(f,{admin1:passwords.admin1,superadmin:passwords.admin1}),false);
  assert.deepEqual(state,before);
});

test('both existing password verifiers rotate without changing roles, identifiers or unrelated accounts', async () => {
  const f=fixture();
  const before=structuredClone(state);
  assert.equal(await execute(f),true);
  for (const name of ['admin1','superadmin']) {
    const updated=state.users[name];
    assert.equal(updated.role,before.users[name].role);
    assert.equal(updated.staffId,before.users[name].staffId);
    assert.notEqual(updated.salt,before.users[name].salt);
    assert.equal(updated.hash,scryptSync(passwords[name],updated.salt,64,{N:32768,r:8,p:3,maxmem:64*1024*1024}).toString('hex'));
    assert.deepEqual(updated.sessions,{});
  }
  assert.deepEqual(state.users.employee1,before.users.employee1);
  assert.deepEqual(state.unrelated,before.unrelated);
  assert.equal(state.audit.length,2);
  assert.deepEqual(state.usedRecoveryGrants,[grantId]);
  const after=structuredClone(state);
  assert.equal(await execute(f),false,'replay must be denied');
  assert.deepEqual(state,after);
});

test('a recovery grant cannot create a missing owner or elevate a wrong-role account', async () => {
  const f=fixture();
  state.users.superadmin.role='employee';
  const before=structuredClone(state);
  assert.equal(await execute(f),false);
  assert.deepEqual(state,before);
});

test('forgot password resets only superadmin and consumes the grant', async () => {
  const f = fixture();
  const before = structuredClone(state.users);
  assert.equal(await execute(f, { superadmin: passwords.superadmin }), true);
  assert.deepEqual(state.users.admin1, before.admin1);
  assert.deepEqual(state.users.employee1, before.employee1);
  assert.deepEqual(state.users.superadmin.sessions, {});
  assert.notEqual(state.users.superadmin.hash, before.superadmin.hash);
  assert.equal(await execute(f), false);
});
