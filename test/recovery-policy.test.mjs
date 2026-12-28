import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyOwnerRecoveryProof } from '../netlify/lib/recovery-policy.mjs';

const now = 1800000000;
const owner = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const issuer = 'https://example.supabase.co/auth/v1';
const token = 'fixture-token-not-a-real-access-token';
const email = 'owner@example.invalid';

function fixture() {
  const config = { enabled: true, userId: owner, email, issuer, expiresAt: now + 900 };
  const user = { id: owner, email, email_confirmed_at: '2020-01-01T00:00:00Z',
    factors: [{ factor_type: 'totp', status: 'verified' }] };
  const claims = { sub: owner, email, iss: issuer, aud: 'authenticated', role: 'authenticated',
    is_anonymous: false, aal: 'aal2', session_id: '00000000-0000-4000-8000-000000000003',
    exp: now + 60, iat: now - 10, amr: [{ method: 'totp', timestamp: now - 10 }] };
  const auth = {
    async getUser(value) { assert.equal(value, token); return { data: { user } }; },
    async getClaims(value) { assert.equal(value, token); return { data: { claims } }; }
  };
  return { config, user, claims, auth };
}
const verify = ({ auth, config }) => verifyOwnerRecoveryProof(auth, token, config, now);

test('accepts a verified owner identity with current TOTP and an active approval window', async () => {
  assert.equal(await verify(fixture()), true);
});
const denials = [
  ['disabled', f => { f.config.enabled = false; }],
  ['invalid owner identifier', f => { f.config.userId = ''; }],
  ['expired approval', f => { f.config.expiresAt = now; }],
  ['unreasonably long approval', f => { f.config.expiresAt = now + 3600; }],
  ['wrong provider', f => { f.claims.iss = 'https://other.example/auth/v1'; }],
  ['wrong identity', f => { f.user.id = other; }],
  ['wrong token subject', f => { f.claims.sub = other; }],
  ['unconfirmed email', f => { delete f.user.email_confirmed_at; }],
  ['wrong email', f => { f.user.email = 'wrong@example.invalid'; }],
  ['anonymous user', f => { f.claims.is_anonymous = true; }],
  ['ordinary password-only sign-in', f => { f.claims.aal = 'aal1'; }],
  ['no verified TOTP factor', f => { f.user.factors = []; }],
  ['unverified TOTP factor', f => { f.user.factors[0].status = 'unverified'; }],
  ['stale MFA proof', f => { f.claims.amr[0].timestamp = now - 301; }],
  ['future MFA proof', f => { f.claims.amr[0].timestamp = now + 1; }],
  ['expired credential', f => { f.claims.exp = now; }],
  ['invalid audience', f => { f.claims.aud = 'other'; }],
  ['provider unavailable', f => { f.auth.getUser = async () => { throw new Error('offline'); }; }],
  ['provider rejects proof', f => { f.auth.getClaims = async () => ({ error: new Error('invalid') }); }],
  ['SDK without provider token verification', f => { delete f.auth.getClaims; }],
];
for (const [name, mutate] of denials) {
  test('denies ' + name, async () => {
    const f = fixture();
    mutate(f);
    assert.equal(await verify(f), false);
  });
}
test('denies a missing token without contacting the provider', async () => {
  const f = fixture();
  let called = false;
  f.auth.getUser = async () => { called = true; };
  assert.equal(await verifyOwnerRecoveryProof(f.auth, '', f.config, now), false);
  assert.equal(called, false);
});
