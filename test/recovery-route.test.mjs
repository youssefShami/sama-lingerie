import test from 'node:test';
import assert from 'node:assert/strict';
import { mock } from 'node:test';

const origin = 'https://store.example.invalid';
const provider = 'https://project.example.invalid';
const callback = origin + '/sama-studio-' + 'a'.repeat(24) + '/recovery';
const owner = 'owner@example.invalid';
let providerCalls = 0;
let rows = new Map();
let proven = null;
mock.module('../netlify/lib/db.mjs', {
  exports: {
    backend: 'supabase', SUPABASE_URL: provider,
    async getSetting(key) { return structuredClone(rows.get(key) || null); },
    async transact(key, operation) {
      const outcome = operation(structuredClone(rows.get(key) || null));
      if (outcome.value !== undefined) rows.set(key, outcome.value);
      return outcome.result;
    },
    sb() { return { auth: {
      async getUser() { providerCalls++; return proven ? { data: { user: proven.user } } : { error: new Error('invalid proof') }; },
      async getClaims() { return proven ? { data: { claims: proven.claims } } : { error: new Error('invalid proof') }; }
    } }; }
  }
});
const { default: handler } = await import('../netlify/functions/recovery.mjs');

function config() {
  Object.assign(process.env, {
    SAMA_PRODUCTION_ORIGIN: origin, SAMA_RECOVERY_ENABLED: 'true', SAMA_RECOVERY_EMAIL: owner,
    SAMA_RECOVERY_CALLBACK: callback, SUPABASE_ANON_KEY: 'sb_publishable_test_fixture'
  });
  rows = new Map(); providerCalls = 0; proven = null;
}
function call(method = 'GET', host = origin, headerOrigin = origin, data = {}, ip = 'test') {
  return handler(new Request(host + '/api/recovery-config', {
    method, headers: { 'content-type': 'application/json', ...(headerOrigin ? { origin: headerOrigin } : {}) },
    ...(method === 'GET' ? {} : { body: JSON.stringify(data) })
  }), { ip });
}
function clickedLink() {
  const now = Math.floor(Date.now() / 1000), id = '00000000-0000-4000-8000-000000000001';
  proven = {
    user: { id, email: owner, email_confirmed_at: '2020-01-01T00:00:00Z' },
    claims: { sub: id, email: owner, iss: provider + '/auth/v1', aud: 'authenticated', role: 'authenticated', is_anonymous: false,
      session_id: '00000000-0000-4000-8000-000000000003', exp: now + 60, iat: now - 10, amr: [{ method: 'otp', timestamp: now - 10 }] }
  };
}
const staff = () => rows.set('accounts-v1', { users: {
  superadmin: { username: 'superadmin', role: 'superadmin', staffId: 'o', salt: 'old', hash: 'old', sessions: { a: 1 } },
  admin1: { username: 'admin1', role: 'admin', staffId: 'a', salt: 'old', hash: 'old', sessions: { a: 1 } }
} });

test('forgot password is unavailable until it is switched on, and discloses nothing', async () => {
  config(); delete process.env.SAMA_RECOVERY_ENABLED;
  for (const response of [await call(), await call('POST', origin, origin, { action: 'email' })]) {
    assert.equal(response.status, 404);
    assert.deepEqual(Object.keys(await response.json()), ['error']);
  }
});
test('the availability check reveals no mailbox, key or address', async () => {
  config();
  const response = await call();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { enabled: true });
});
test('another site cannot use it', async () => {
  config();
  assert.equal((await call('GET', 'https://other.example.invalid', 'https://other.example.invalid')).status, 403);
  assert.equal((await call('POST', origin, '', { action: 'email' })).status, 403);
  assert.equal((await call('POST', origin, 'https://other.example.invalid', { action: 'email' })).status, 403);
  assert.equal(providerCalls, 0);
});
test('the email goes only to the configured mailbox and private page, without creating users', async t => {
  config();
  const send = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(new URL(url).origin, provider);
    assert.equal(new URL(url).searchParams.get('redirect_to'), callback);
    const payload = JSON.parse(init.body);
    assert.equal(payload.email, owner);
    assert.equal(payload.create_user, false);
    return Response.json({});
  });
  const request = (extra = {}, ip) => call('POST', origin, origin, { action: 'email', ...extra }, ip);
  assert.equal((await request({ email: 'other@example.invalid' })).status, 403);
  assert.equal((await request({ redirect: 'https://other.invalid' })).status, 403);
  assert.equal(send.mock.callCount(), 0);
  const answer = await request();
  assert.equal(answer.status, 202);
  assert.deepEqual(await answer.json(), { ok: true });
  assert.equal(send.mock.callCount(), 1);
  process.env.SUPABASE_ANON_KEY = 'sb_secret_fixture';
  assert.equal((await request()).status, 404, 'never send with a secret key');
  process.env.SUPABASE_ANON_KEY = 'sb_publishable_test_fixture';
  process.env.SAMA_RECOVERY_CALLBACK = 'https://other.invalid/recovery';
  assert.equal((await request()).status, 404);
  assert.equal(send.mock.callCount(), 1);
});
test('repeated presses cannot flood the owner inbox', async t => {
  config();
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  const request = ip => call('POST', origin, origin, { action: 'email' }, ip);
  for (let i = 0; i < 3; i++) assert.equal((await request('visitor-1')).status, 202);
  assert.equal((await request('visitor-1')).status, 429);
  for (let i = 0; i < 3; i++) assert.equal((await request('visitor-' + (i + 2))).status, 202);
  assert.equal((await request('visitor-9')).status, 429, 'six an hour for everyone together');
  assert.equal(send.mock.callCount(), 6);
});
test('a made-up proof never changes staff passwords', async () => {
  config(); staff();
  const before = structuredClone(rows.get('accounts-v1'));
  const response = await call('POST', origin, origin, { proof: 'not-a-real-token-but-long-enough-to-check', password: 'fixture-superadmin-password-2' });
  assert.equal(response.status, 403);
  assert.equal(providerCalls, 1);
  assert.deepEqual(rows.get('accounts-v1'), before);
  assert.equal((await call('POST', origin, origin, { proof: 'x'.repeat(40), password: 'fixture-superadmin-password-2', admin1: 'fixture-primary-password-1' })).status, 403);
});
test('opening the emailed link lets the owner set a new Superadmin password once', async () => {
  config(); staff(); clickedLink();
  const before = structuredClone(rows.get('accounts-v1'));
  const reset = () => call('POST', origin, origin, { proof: 'provider-issued-token-from-the-email-link', password: 'fixture-superadmin-password-2' });
  const response = await reset();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
  const after = rows.get('accounts-v1');
  assert.notEqual(after.users.superadmin.hash, before.users.superadmin.hash);
  assert.deepEqual(after.users.superadmin.sessions, {});
  assert.deepEqual(after.users.admin1, before.users.admin1);
  assert.equal(response.headers.get('set-cookie'), null, 'recovery never signs anyone in');
  assert.equal((await reset()).status, 403, 'the same link cannot be used twice');
});
