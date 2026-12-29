// Proves that a website customer owns the phone number they typed, with a code sent on WhatsApp.
// Off unless SAMA_PHONE_CHECK is "on" and the three WhatsApp settings are present. See HOSTING.md.
import { createHash, randomInt } from 'node:crypto';
import { transact } from './db.mjs';
import { overLimit } from './limits.mjs';

export const env = (key) => { try { return globalThis.Netlify?.env.get(key) || process.env[key] || ''; } catch { return process.env[key] || ''; } };
const CODE_MS = 10 * 60 * 1000, RESEND_MS = 60 * 1000, TRIES = 5;
// Every code costs money, so sending is limited per order, phone, connection and day.
const SENDS = { order: 4, phone: 5, address: 15 };
const digest = (value) => createHash('sha256').update(value).digest('hex');

export function phoneCheckOn() {
  return env('SAMA_PHONE_CHECK') === 'on' &&
    ['SAMA_WHATSAPP_PHONE_ID', 'SAMA_WHATSAPP_TOKEN', 'SAMA_WHATSAPP_TEMPLATE'].every(env);
}

/** International digits for WhatsApp. A number without a country code is Lebanese. */
export function internationalPhone(phone) {
  let digits = phone.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) digits = digits.slice(1);
  else if (digits.startsWith('00')) digits = digits.slice(2);
  else if (/^0\d+$/.test(digits)) digits = '961' + digits.slice(1);
  else if (/^\d{7,8}$/.test(digits)) digits = '961' + digits;
  return digits.replace(/\D/g, '');
}

async function sendCode(to, code, lang) {
  try {
    const response = await fetch(`https://graph.facebook.com/v23.0/${env('SAMA_WHATSAPP_PHONE_ID')}/messages`, {
      method: 'POST', signal: AbortSignal.timeout(8000),
      headers: { authorization: 'Bearer ' + env('SAMA_WHATSAPP_TOKEN'), 'content-type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp', to, type: 'template',
        template: {
          name: env('SAMA_WHATSAPP_TEMPLATE'), language: { code: lang },
          components: [
            { type: 'body', parameters: [{ type: 'text', text: code }] },
            { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] }
          ]
        }
      })
    });
    if (response.ok) return true;
    // Meta's error number only: never the phone, the code or the token.
    const problem = await response.json().catch(() => null);
    console.error('WhatsApp code not sent', response.status, Number(problem?.error?.code) || '');
  } catch (error) { console.error('WhatsApp code not sent', error.name); }
  return false;
}

async function sendingLimited(to, seed, ip) {
  if (await overLimit('code-order', seed, SENDS.order, 3600)) return true;
  if (await overLimit('code-phone', to, SENDS.phone, 3600)) return true;
  if (ip && ip !== 'unknown' && await overLimit('code-address', ip, SENDS.address, 3600)) return true;
  return overLimit('code-day', 'all', Number(env('SAMA_PHONE_DAILY_CODES')) || 200, 86400);
}

/**
 * Returns { verified } when the order may continue, or { ask } with what the customer has to do next.
 * `seed` identifies this one checkout, so a code never works for another customer or another number.
 */
export async function checkPhone({ phone, seed, lang, ip, code, resend, skip }) {
  const to = internationalPhone(phone);
  const key = 'login-code-' + digest(to + ':' + seed);
  const hash = (value) => digest(key + ':' + value);
  const ask = (reason, sentAt) => ({
    ask: { reason, phone: '+' + to, wait: Math.max(0, Math.ceil((sentAt + RESEND_MS - Date.now()) / 1000)) }
  });
  const fresh = String(randomInt(1000000)).padStart(6, '0');

  const step = await transact(key, (saved) => {
    const now = Date.now(), live = saved?.expires > now;
    if (live && saved.verified) return { result: { verified: true } };
    // Only after a code was asked for, so the choice is made knowingly.
    if (saved && skip) return { result: { verified: false } };
    if (live && code && !resend) {
      if (saved.tries >= TRIES) return { result: ask('expired', saved.sentAt) };
      if (hash(code) === saved.hash) return { value: { ...saved, verified: true }, result: { verified: true } };
      const tries = saved.tries + 1;
      return { value: { ...saved, tries }, result: ask(tries >= TRIES ? 'expired' : 'wrong', saved.sentAt) };
    }
    if (saved && !live && code && !resend) return { result: ask('expired', 0) };
    if (live && (!resend || now - saved.sentAt < RESEND_MS)) return { result: ask(saved.unsent ? 'unsent' : 'sent', saved.sentAt) };
    return { value: { hash: hash(fresh), tries: 0, sentAt: now, expires: now + CODE_MS }, result: { send: now } };
  });
  if (!step.send) return step;

  if (!await sendingLimited(to, seed, ip) && await sendCode(to, fresh, lang)) return ask('sent', step.send);
  await transact(key, (saved) => ({ value: { ...saved, unsent: true }, result: null }));
  return ask('unsent', step.send);
}
