// Proves that a website customer owns the phone number they typed, with an SMS code sent by Google.
// Off unless SAMA_PHONE_CHECK is "sms" and SAMA_SMS_GOOGLE_KEY is present. See HOSTING.md.
import { createHash, randomBytes } from 'node:crypto';
import { transact } from './db.mjs';
import { overLimit } from './limits.mjs';
import { env, internationalPhone } from './phone-check.mjs';

const MINUTE = 60 * 1000, DAY = 24 * 60 * MINUTE;
const CODE_MS = 10 * MINUTE, RESEND_MS = 90 * 1000, TRIES = 5;
// A phone that was verified once is not texted again from the same browser for this long.
const REMEMBER_MS = 180 * DAY;
// Google does not charge for the first ten SMS of a day, so that is where it stops unless the owner allows more.
const FREE_PER_DAY = 10, PER_PHONE = 3, PER_ADDRESS = 5;
const COOKIE = '__Secure-sama-phone';
const digest = (value) => createHash('sha256').update(value).digest('hex');

export const smsCheckOn = () => env('SAMA_PHONE_CHECK') === 'sms' && !!env('SAMA_SMS_GOOGLE_KEY');

/** Landlines cannot receive a code and other countries cost more, so neither is ever sent one. */
export const lebaneseMobile = (digits) => /^961(?:3|70|71|76|78|79|81)\d{6}$/.test(digits);

/** The browser's own random name. It is what makes a verified phone remembered on this device only. */
export function deviceOf(req) {
  const found = new RegExp('(?:^|;\\s*)' + COOKIE + '=([a-f0-9]{32})(?:;|$)').exec(req.headers.get('cookie') || '');
  return found ? found[1] : randomBytes(16).toString('hex');
}
export const deviceCookie = (device) =>
  `${COOKIE}=${device}; Path=/api/orders; Max-Age=${REMEMBER_MS / 1000}; HttpOnly; Secure; SameSite=Strict`;

async function google(path, body, lang) {
  try {
    const response = await fetch('https://identitytoolkit.googleapis.com/v1/' + path, {
      method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(8000),
      headers: { 'x-goog-api-key': env('SAMA_SMS_GOOGLE_KEY'), 'content-type': 'application/json', ...(lang ? { 'x-firebase-locale': lang } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    const data = await response.json().catch(() => null);
    if (response.ok) return { data };
    // Google's error name only, such as INVALID_CODE: never the phone, the code or the key.
    const problem = /^[A-Z_]+/.exec(data?.error?.message || '')?.[0] || String(response.status);
    if (problem !== 'INVALID_CODE') console.error('Google SMS refused', path.split('?')[0], problem);
    return { problem };
  } catch (error) {
    console.error('Google SMS not reached', error.name);
    return { problem: 'OFFLINE' };
  }
}

let siteKey = '';
async function robotKey() {
  if (!siteKey) siteKey = (await google('recaptchaParams')).data?.recaptchaSiteKey || '';
  return siteKey;
}

async function sendingLimited(to, ip) {
  if (await overLimit('sms-phone', to, PER_PHONE, DAY / 1000)) return true;
  if (ip && ip !== 'unknown' && await overLimit('sms-address', ip, PER_ADDRESS, 3600)) return true;
  const most = /^\d{1,5}$/.test(env('SAMA_SMS_DAILY')) ? Number(env('SAMA_SMS_DAILY')) : FREE_PER_DAY;
  // Google Cloud bills by the day in California.
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
  return overLimit('sms-day', today, most, 2 * DAY / 1000);
}

/**
 * Returns { verified: true } when the order may continue, or { ask } with what the page has to do next:
 * robot (Google's own check, needed before each SMS), sent, wrong, expired, country, busy or unsent.
 */
export async function checkSms({ phone, device, lang, ip, code, resend, robot }) {
  const to = internationalPhone(phone);
  const ask = (reason, sentAt) => ({
    ask: { channel: 'sms', reason, ...(sentAt ? { phone: '+' + to, wait: Math.max(0, Math.ceil((sentAt + RESEND_MS - Date.now()) / 1000)) } : {}) }
  });
  if (!lebaneseMobile(to)) return ask('country');
  const key = 'login-sms-' + digest(device + ':' + to);

  const step = await transact(key, (saved) => {
    const now = Date.now(), live = saved?.expires > now;
    if (live && saved.verified) return { result: { verified: true } };
    const waiting = live && saved.session;
    if (code && !resend) {
      if (!waiting || saved.tries >= TRIES) return { result: ask('expired', saved?.sentAt) };
      return { value: { ...saved, tries: saved.tries + 1 }, result: { check: saved } };
    }
    // A reloaded page or an edited order goes on with the code that was already paid for.
    if (waiting && (!resend || now - saved.sentAt < RESEND_MS)) return { result: ask('sent', saved.sentAt) };
    return { result: { send: true } };
  });
  if (!step.send && !step.check) return step;

  if (step.check) {
    const { session, tries, sentAt } = step.check;
    const { data, problem } = await google('accounts:signInWithPhoneNumber', { sessionInfo: session, code });
    if (data?.phoneNumber === '+' + to) {
      await transact(key, () => ({ value: { verified: true, expires: Date.now() + REMEMBER_MS }, result: null }));
      // Google made an account for this phone. The store has no use for it.
      if (data.idToken) await google('accounts:delete', { idToken: data.idToken });
      return { verified: true };
    }
    if (problem === 'INVALID_CODE') return ask(tries + 1 >= TRIES ? 'expired' : 'wrong', sentAt);
    return ask(problem === 'OFFLINE' ? 'busy' : 'expired', sentAt);
  }

  if (!robot) {
    const site = await robotKey();
    return site ? { ask: { ...ask('robot').ask, siteKey: site } } : ask('busy');
  }
  if (await sendingLimited(to, ip)) return ask('busy');
  const { data, problem } = await google('accounts:sendVerificationCode', { phoneNumber: '+' + to, recaptchaToken: robot }, lang);
  if (!data?.sessionInfo) return ask(problem === 'INVALID_PHONE_NUMBER' ? 'unsent' : 'busy');
  const now = Date.now();
  await transact(key, () => ({ value: { session: data.sessionInfo, tries: 0, sentAt: now, expires: now + CODE_MS }, result: null }));
  return ask('sent', now);
}
