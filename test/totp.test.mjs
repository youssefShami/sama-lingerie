import { test } from 'node:test';
import assert from 'node:assert/strict';
import { totp, encodeBase32, verifyTotp } from '../netlify/lib/totp.mjs';
test('TOTP matches the RFC 6238 SHA-1 test vector and rejects reused steps',()=>{
  const key=Buffer.from('12345678901234567890');
  assert.equal(encodeBase32(key),'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.equal(totp(key.toString('hex'),1),'287082');
  assert.equal(verifyTotp(key.toString('hex'),'287082',-1,59000),1);
  assert.equal(verifyTotp(key.toString('hex'),'287082',1,59000),null);
});
