import { createHmac, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function encodeBase32(bytes) {
  let bits = 0, value = 0, output = '';
  for (const byte of bytes) { value = (value << 8) | byte; bits += 8; while(bits >= 5) { output += alphabet[(value >>> (bits -= 5)) & 31]; } }
  if (bits) output += alphabet[(value << (5-bits)) & 31];
  return output;
}
export function totp(secret, step) {
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(step));
  const bytes = createHmac('sha1', Buffer.from(secret,'hex')).update(counter).digest();
  const offset = bytes.at(-1) & 15;
  return String((bytes.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(6,'0');
}
export const makeTotpSecret = () => randomBytes(20).toString('hex');
export const recoveryHash = code => createHash('sha256').update(code).digest('hex');
export const makeRecoveryCodes = () => Array.from({length:8},()=>randomBytes(12).toString('hex'));
export function verifyTotp(secret, code, lastStep = -1, now = Date.now()) {
  if (!/^[0-9]{6}$/.test(code || '')) return null;
  const step = Math.floor(now/30000);
  for (const counter of [step,step-1,step+1]) {
    if (counter > lastStep && timingSafeEqual(Buffer.from(totp(secret,counter)),Buffer.from(code))) return counter;
  }
  return null;
}
