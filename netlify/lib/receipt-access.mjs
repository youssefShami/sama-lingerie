import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { getSetting, transact } from './db.mjs';

export const saleId = (value) => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
const KEY = 'pos-receipt-signing-v1';
async function secret(create) {
  const existing = await getSetting(KEY);
  if (existing || !create) return existing?.secret;
  return transact(KEY, (state) => {
    if (state) return { result: state.secret };
    const token = randomBytes(32).toString('hex');
    return { value: { secret: token }, result: token };
  });
}
const digest = (key, id, expires) => createHmac('sha256', key).update(id + '.' + expires).digest('hex');
const expiry = () => Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60;
const linkSignature = (key, payload) => createHmac('sha256', key)
  .update('sama-receipt-link-v2:').update(payload).digest().subarray(0, 16);

export async function receiptCode(id) {
  const payload = Buffer.alloc(20);
  Buffer.from(id.replaceAll('-', ''), 'hex').copy(payload);
  payload.writeUInt32BE(expiry(), 16);
  return Buffer.concat([payload, linkSignature(await secret(true), payload)]).toString('base64url');
}

export async function saleIdFromReceiptCode(code) {
  if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{48}$/.test(code)) return null;
  const bytes = Buffer.from(code, 'base64url');
  if (bytes.readUInt32BE(16) <= Math.floor(Date.now() / 1000)) return null;
  const key = await secret(false);
  if (!key || !timingSafeEqual(bytes.subarray(20), linkSignature(key, bytes.subarray(0, 20)))) return null;
  const value = bytes.subarray(0, 16).toString('hex');
  const id = [value.slice(0, 8), value.slice(8, 12), value.slice(12, 16), value.slice(16, 20), value.slice(20)].join('-');
  return saleId(id) ? id : null;
}

export async function receiptToken(id) {
  const expires = expiry();
  return expires + '.' + digest(await secret(true), id, expires);
}
export async function authorizedToken(id, value) {
  if (typeof value !== 'string' || !/^\d{10}\.[a-f0-9]{64}$/.test(value)) return false;
  const [expires, signature] = value.split('.');
  if (Number(expires) <= Math.floor(Date.now() / 1000)) return false;
  const key = await secret(false);
  return !!key && timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(digest(key, id, expires), 'hex'));
}
