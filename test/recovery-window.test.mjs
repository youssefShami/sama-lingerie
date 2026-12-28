import test from 'node:test';
import assert from 'node:assert/strict';
import { recoverySettings, recoveryOrigin, publicAuthKey } from '../netlify/lib/recovery-window.mjs';

const origin = 'https://store.example.invalid';
const callback = origin + '/sama-studio-' + 'a'.repeat(24) + '/recovery';
const config = { SAMA_RECOVERY_ENABLED: 'true', SAMA_RECOVERY_EMAIL: 'owner@example.invalid', SAMA_RECOVERY_CALLBACK: callback };
const check = (overrides, site = origin) => recoverySettings(key => ({ ...config, ...overrides })[key] || '', site);

test('forgot password needs the switch, the owner mailbox and the exact private page', () => {
  assert.deepEqual(check({}), { email: 'owner@example.invalid', callback });
  for (const override of [
    { SAMA_RECOVERY_ENABLED: '' }, { SAMA_RECOVERY_ENABLED: 'yes' }, { SAMA_RECOVERY_EMAIL: 'wrong' }, { SAMA_RECOVERY_EMAIL: '' },
    { SAMA_RECOVERY_CALLBACK: '' }, { SAMA_RECOVERY_CALLBACK: 'https://other.invalid/sama-studio-' + 'a'.repeat(24) + '/recovery' },
    { SAMA_RECOVERY_CALLBACK: callback + '.html' }, { SAMA_RECOVERY_CALLBACK: callback + '?next=https://other.invalid' },
    { SAMA_RECOVERY_CALLBACK: origin + '/recovery' }
  ]) assert.equal(check(override), null);
  assert.equal(check({}, null), null);
});
test('only exact HTTPS origins can be used', () => {
  assert.equal(recoveryOrigin('https://example.invalid'), 'https://example.invalid');
  for (const url of ['http://example.invalid', 'https://example.invalid/path', 'https://user:pass@example.invalid', 'https://example.invalid/', '']) {
    assert.equal(recoveryOrigin(url), null);
  }
});
test('a secret or service-role key is never accepted for sending the email', () => {
  const key = role => 'fixture.' + Buffer.from(JSON.stringify({ role })).toString('base64url') + '.fixture';
  assert.equal(publicAuthKey(key('anon')), true);
  assert.equal(publicAuthKey('sb_publishable_fixture'), true);
  assert.equal(publicAuthKey(key('service_role')), false);
  assert.equal(publicAuthKey('sb_secret_fixture'), false);
  assert.equal(publicAuthKey(''), false);
});
