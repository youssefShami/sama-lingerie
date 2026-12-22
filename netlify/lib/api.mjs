// Shared helpers for the Sama API (Netlify Functions v2)
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { getSetting, transact } from './db.mjs';
import { identity, isAdmin } from './accounts.mjs';
export { identity, isAdmin };

export const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers }
  });

export function sameOrigin(req) {
  const origin = req.headers.get('origin');
  return origin ? origin === new URL(req.url).origin : req.headers.get('sec-fetch-site') !== 'cross-site';
}

export async function requireAdmin(req) {
  if (!sameOrigin(req)) return forbidden();
  const user = await identity(req);
  if (!user) return unauthorized();
  return isAdmin(user) ? null : forbidden();
}

export const unauthorized = () => json({ error: 'Sign in to continue' }, 401);
export const forbidden = () => json({ error: 'Access denied' }, 403);
export const invalidBody = (error) => json({ error: error.status ? error.message : 'Invalid request body' }, error.status || 400);

/* ---------------- "I'm not a robot": signed proof-of-work challenge ----------------
   The browser asks for a challenge, computes a nonce so that sha256(seed + nonce) starts with
   `bits` zero bits (≈ half a second of hashing for a human's browser, expensive for bulk bots),
   and sends seed + nonce with the order. The seed is HMAC-signed so it cannot be forged, expires
   in 10 minutes, and can only be used once (unique column in the orders table). */
const secret = async () => {
  const key = 'checkout-signing-v1';
  const saved = await getSetting(key);
  if (saved) return saved.secret;
  return transact(key, (state) => {
    if (state) return { result: state.secret };
    const secret = randomBytes(32).toString('hex');
    return { value: { secret }, result: secret };
  });
};
export const CAPTCHA_BITS = 15;
export async function makeChallenge() {
  const seed = randomBytes(12).toString('hex');
  const exp = Date.now() + 10 * 60 * 1000;
  const sig = createHmac('sha256', await secret()).update(`${seed}.${exp}`).digest('hex').slice(0, 32);
  return { seed, exp, sig, bits: CAPTCHA_BITS };
}
export async function verifyChallenge(challenge) {
  const { seed, exp, sig, nonce } = challenge || {};
  if (typeof seed !== 'string' || !/^[a-f0-9]{24}$/.test(seed) || !Number.isSafeInteger(exp) ||
      typeof sig !== 'string' || !/^[a-f0-9]{32}$/.test(sig) || !Number.isSafeInteger(nonce) || nonce < 0) return 'captcha invalid';
  if (Date.now() > Number(exp)) return 'captcha expired';
  const good = createHmac('sha256', await secret()).update(`${seed}.${exp}`).digest('hex').slice(0, 32);
  if (!timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return 'captcha invalid';
  const h = createHash('sha256').update(`${seed}${nonce}`).digest();
  let zeros = 0;
  for (const byte of h) { if (byte === 0) { zeros += 8; continue; } zeros += Math.clz32(byte) - 24; break; }
  if (zeros < CAPTCHA_BITS) return 'captcha not solved';
  return null;
}
