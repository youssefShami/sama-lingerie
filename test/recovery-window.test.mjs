import test from 'node:test';
import assert from 'node:assert/strict';
import { ownerRecoveryWindow, recoveryOrigin, publicAuthKey } from '../netlify/lib/recovery-window.mjs';

const now = 1800000000;
const config = {
  SAMA_RECOVERY_ENABLED:'true', SAMA_RECOVERY_UNTIL:String(now + 900),
  SAMA_RECOVERY_UID:'00000000-0000-4000-8000-000000000001',
  SAMA_RECOVERY_GRANT_ID:'00000000-0000-4000-8000-000000000002',
  SAMA_RECOVERY_EMAIL:'owner@example.invalid'
};
const check = overrides => ownerRecoveryWindow(key => ({ ...config, ...overrides })[key] || '', now);
test('recovery needs an explicitly configured, bounded window', () => {
  assert.equal(check({}).enabled, true);
  for (const override of [
    {SAMA_RECOVERY_ENABLED:''}, {SAMA_RECOVERY_UID:'anyone'}, {SAMA_RECOVERY_GRANT_ID:''},
    {SAMA_RECOVERY_EMAIL:'wrong'}, {SAMA_RECOVERY_UNTIL:String(now)},
    {SAMA_RECOVERY_UNTIL:String(now+1801)}, {SAMA_RECOVERY_UNTIL:'forever'}
  ]) assert.equal(check(override), null);
});
test('only exact HTTPS origins can be used', () => {
  assert.equal(recoveryOrigin('https://example.invalid'),'https://example.invalid');
  for (const url of ['http://example.invalid','https://example.invalid/path','https://user:pass@example.invalid','https://example.invalid/','']) {
    assert.equal(recoveryOrigin(url), null);
  }
});
test('never return a secret or service-role API credential to the browser', () => {
  const key = role => 'fixture.' + Buffer.from(JSON.stringify({role})).toString('base64url') + '.fixture';
  assert.equal(publicAuthKey(key('anon')), true);
  assert.equal(publicAuthKey('sb_publishable_fixture'), true);
  assert.equal(publicAuthKey(key('service_role')), false);
  assert.equal(publicAuthKey('sb_secret_fixture'), false);
  assert.equal(publicAuthKey(''), false);
});
