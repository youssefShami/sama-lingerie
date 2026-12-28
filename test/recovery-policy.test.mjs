import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyOwnerRecoveryProof, LINK_SECONDS } from '../netlify/lib/recovery-policy.mjs';

const now = 1800000000;
const uid = '00000000-0000-4000-8000-000000000001';
const session = '00000000-0000-4000-8000-000000000003';
const issuer = 'https://example.supabase.co/auth/v1';
const email = 'owner@example.invalid';
const token = 'simulated-provider-proof-not-a-real-token';
const config = { email, issuer };

function fixture(change = () => {}) {
  const user = { id: uid, email, email_confirmed_at: '2020-01-01T00:00:00Z' };
  const claims = { sub: uid, email, iss: issuer, aud: 'authenticated', role: 'authenticated', is_anonymous: false,
    session_id: session, exp: now + 60, iat: now - 10, amr: [{ method: 'otp', timestamp: now - 10 }] };
  const result = { user, claims, config: { ...config } };
  change(result);
  const auth = {
    async getUser() { return result.userError ? { error: new Error('no') } : { data: { user: result.user } }; },
    async getClaims() { return result.claimsError ? { error: new Error('no') } : { data: { claims: result.claims } }; }
  };
  return verifyOwnerRecoveryProof(auth, result.token ?? token, result.config, now);
}

test('a fresh click on the owner email link is accepted and identifies its session', async () => {
  assert.equal(await fixture(), session);
  assert.equal(await fixture(f => { f.claims.amr = [{ method: 'magiclink', timestamp: now - 5 }]; }), session);
  assert.equal(await fixture(f => { f.user.email = 'Owner@Example.invalid'; }), session);
});

const denied = {
  'another mailbox': f => { f.user.email = f.claims.email = 'other@example.invalid'; },
  'a mailbox that differs between identity and token': f => { f.claims.email = 'other@example.invalid'; },
  'an unconfirmed email': f => { delete f.user.email_confirmed_at; },
  'a token for a different user': f => { f.claims.sub = '00000000-0000-4000-8000-000000000009'; },
  'another provider': f => { f.claims.iss = 'https://other.supabase.co/auth/v1'; },
  'an anonymous user': f => { f.claims.is_anonymous = true; },
  'a service or anon role': f => { f.claims.role = 'anon'; },
  'a wrong audience': f => { f.claims.aud = 'other'; },
  'an expired token': f => { f.claims.exp = now; },
  'a token from the future': f => { f.claims.iat = now + 5; },
  'a missing session': f => { delete f.claims.session_id; },
  'a password sign-in': f => { f.claims.amr = [{ method: 'password', timestamp: now - 10 }]; },
  'a social sign-in': f => { f.claims.amr = [{ method: 'oauth', timestamp: now - 10 }]; },
  'an email link mixed with a password sign-in': f => { f.claims.amr.push({ method: 'password', timestamp: now - 10 }); },
  'a link opened too long ago': f => { f.claims.amr = [{ method: 'otp', timestamp: now - LINK_SECONDS - 1 }]; },
  'an old session that was only refreshed': f => { f.claims.amr = [{ method: 'otp', timestamp: now - 7200 }, { method: 'token_refresh', timestamp: now - 5 }]; },
  'a refresh without any email link': f => { f.claims.amr = [{ method: 'token_refresh', timestamp: now - 5 }]; },
  'missing sign-in methods': f => { delete f.claims.amr; },
  'a provider that rejects the identity': f => { f.userError = true; },
  'a provider that rejects the token': f => { f.claimsError = true; },
  'a short token': f => { f.token = 'short'; },
  'a malformed owner mailbox setting': f => { f.config.email = 'wrong'; },
  'a malformed provider setting': f => { f.config.issuer = 'http://example.supabase.co/auth/v1'; }
};
for (const [name, change] of Object.entries(denied)) {
  test('denies ' + name, async () => assert.equal(await fixture(change), false));
}

test('a provider failure is a denial, never an exception', async () => {
  const auth = { async getUser() { throw new Error('network'); }, async getClaims() { throw new Error('network'); } };
  assert.equal(await verifyOwnerRecoveryProof(auth, token, config, now), false);
  assert.equal(await verifyOwnerRecoveryProof({}, token, config, now), false);
});
