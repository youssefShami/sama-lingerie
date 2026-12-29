import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test, { mock } from 'node:test';

const data = new Map();
let revision = 0;
const store = name => ({
  async get(key, options) {
    const found = data.get(name + '/' + key);
    if (!found) return null;
    return options?.type === 'json' ? structuredClone(found.value) : JSON.stringify(found.value);
  },
  async getWithMetadata(key) {
    const found = data.get(name + '/' + key);
    return found ? { data: structuredClone(found.value), etag: found.etag } : null;
  },
  async set(key, value) { data.set(name + '/' + key, { value: JSON.parse(value), etag: String(++revision) }); },
  async setJSON(key, value, { onlyIfNew, onlyIfMatch } = {}) {
    const found = data.get(name + '/' + key);
    if ((onlyIfNew && found) || (onlyIfMatch && found?.etag !== onlyIfMatch)) return { modified: false };
    data.set(name + '/' + key, { value: structuredClone(value), etag: String(++revision) });
    return { modified: true };
  },
  async delete(key) { data.delete(name + '/' + key); },
  async list() { return { blobs: [] }; }
});
mock.module('@netlify/blobs', { exports: { getStore: options => store(typeof options === 'string' ? options : options.name) } });
const { default: orders } = await import('../netlify/functions/orders.mjs');
const { lebaneseMobile } = await import('../netlify/lib/sms-check.mjs');
const { setCatalog, getSetting } = await import('../netlify/lib/db.mjs');
await setCatalog({ products: [{ id: 'none', en: 'Item', ar: 'قطعة', price: 10, img: 'x', sizes: ['M'], colors: [] }], colors: {}, about: {} });

const CODE = '123456', calls = [];
let sessions = 0, refuse = '', offline = false;
const texts = () => calls.filter(({ path }) => path === 'accounts:sendVerificationCode');
mock.method(globalThis, 'fetch', async (address, options) => {
  const url = String(address);
  assert.ok(url.startsWith('https://identitytoolkit.googleapis.com/v1/'), url);
  assert.equal(options.headers['x-goog-api-key'], 'test-key');
  assert.equal(url.includes('test-key'), false, 'the key stays out of addresses');
  if (offline) throw new TypeError('offline');
  const path = url.split('/v1/')[1], body = options.body ? JSON.parse(options.body) : null;
  calls.push({ path, body, lang: options.headers['x-firebase-locale'] });
  const fail = (message) => new Response(JSON.stringify({ error: { message } }), { status: 400 });
  if (path === 'recaptchaParams') return new Response('{"recaptchaSiteKey":"site-key"}');
  if (path === 'accounts:delete') return new Response('{}');
  if (path === 'accounts:sendVerificationCode') return refuse ? fail(refuse) : new Response(JSON.stringify({ sessionInfo: body.phoneNumber + '#' + ++sessions }));
  return body.code === CODE ? new Response(JSON.stringify({ phoneNumber: body.sessionInfo.split('#')[0], idToken: 'id-token' })) : fail('INVALID_CODE');
});
mock.method(console, 'error', () => {});
Object.assign(process.env, { SAMA_PHONE_CHECK: 'sms', SAMA_SMS_GOOGLE_KEY: 'test-key', SAMA_SMS_DAILY: '100' });

const url = 'https://store.example/api/orders';
async function solved() {
  const challenge = await (await orders(new Request(url + '?challenge=1'))).json();
  for (let nonce = 0; ; nonce++) {
    const hash = createHash('sha256').update(challenge.seed + nonce).digest();
    if (hash[0] === 0 && hash[1] < 2) return { ...challenge, nonce };
  }
}
let address = 0;
/** One customer's browser, which keeps the cookie it is given. */
function browser(ip = '10.3.0.' + ++address) {
  let cookie = '';
  return async (captcha, phone, extra = {}) => {
    const response = await orders(new Request(url, {
      method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://store.example', cookie },
      body: JSON.stringify({ captcha, name: 'Test Person', phone, address: 'Test street 1', items: [{ id: 'none', size: 'M', color: '', qty: 1 }], ...extra })
    }), { ip });
    const given = response.headers.get('set-cookie');
    if (given) { assert.match(given, /; HttpOnly; Secure; SameSite=Strict$/); cookie = given.split(';')[0]; }
    return { status: response.status, ...await response.json() };
  };
}
const robot = { phoneRobot: 'google-token' };
const saved = async (id) => (await getSetting('commerce-v1'))?.orders?.[id];

test('an order is saved only after the right SMS code', async () => {
  const place = browser(), captcha = await solved();
  assert.equal(captcha.check, 'sms');
  const first = await place(captcha, '76 300 001', { lang: 'ar' });
  assert.deepEqual([first.status, first.channel, first.reason, first.siteKey], [403, 'sms', 'robot', 'site-key']);
  assert.equal(texts().length, 0, 'nothing is paid before Google checked the visitor');
  const asked = await place(captcha, '76 300 001', { lang: 'ar', ...robot });
  assert.deepEqual([asked.reason, asked.phone], ['sent', '+96176300001']);
  assert.deepEqual([texts()[0].body.phoneNumber, texts()[0].body.recaptchaToken, texts()[0].lang], ['+96176300001', 'google-token', 'ar']);
  assert.equal((await place(captcha, '76 300 001', { lang: 'ar', phoneSkip: true })).status, 403, 'there is no way around the code');
  assert.equal((await place(captcha, '76 300 001', { lang: 'ar', phoneCode: '000000' })).reason, 'wrong');
  assert.equal((await place(captcha, '76 300 001', { lang: 'ar', phoneCode: '12' })).reason, 'wrong');
  assert.equal(await saved(captcha.seed), undefined);
  const placed = await place(captcha, '76 300 001', { lang: 'ar', phoneCode: CODE });
  assert.deepEqual([placed.status, placed.phoneVerified], [201, true]);
  assert.equal((await saved(captcha.seed)).phoneVerified, true);
  assert.equal(texts().length, 1);
  assert.equal(calls.at(-1).path, 'accounts:delete', 'no customer account stays at Google');
});

test('a verified phone is not texted again from the same browser, only from another one', async () => {
  const place = browser(), before = texts().length;
  await place(await solved(), '76 300 002', robot);
  const captcha = await solved();
  assert.equal((await place(captcha, '76 300 002')).reason, 'sent', 'a reloaded page goes on with the same code');
  assert.equal((await place(captcha, '76 300 002', { phoneCode: CODE })).status, 201);
  const again = await place(await solved(), '+961 76 300 002');
  assert.deepEqual([again.status, again.phoneVerified], [201, true]);
  assert.equal(texts().length - before, 1);
  assert.equal((await place(await solved(), '76 300 003')).reason, 'robot', 'another number is asked');
  assert.equal((await browser()(await solved(), '76 300 002')).reason, 'robot', 'another browser is asked');
});

test('a new code waits, and five wrong tries end the old one', async (t) => {
  const place = browser(), captcha = await solved(), before = texts().length;
  await place(captcha, '76 300 004', robot);
  assert.equal((await place(captcha, '76 300 004', { phoneResend: true, ...robot })).reason, 'sent');
  assert.equal(texts().length - before, 1, 'too soon for another one');
  const reasons = [];
  for (let i = 0; i < 5; i++) reasons.push((await place(captcha, '76 300 004', { phoneCode: '000000' })).reason);
  assert.deepEqual(reasons, ['wrong', 'wrong', 'wrong', 'wrong', 'expired']);
  assert.equal((await place(captcha, '76 300 004', { phoneCode: CODE })).reason, 'expired');
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 100 * 1000);
  assert.equal((await place(captcha, '76 300 004', { phoneResend: true })).reason, 'robot');
  assert.equal((await place(captcha, '76 300 004', { phoneResend: true, ...robot })).reason, 'sent');
  assert.equal(texts().length - before, 2);
  assert.equal((await place(captcha, '76 300 004', { phoneCode: CODE })).status, 201);
});

test('landlines and foreign numbers never cost an SMS', async () => {
  const before = calls.length;
  for (const phone of ['07 123 456', '01 234 567', '+33 6 12 34 56 78', '+1 201 252 6423', '76 12 34']) {
    assert.notEqual((await browser()(await solved(), phone, robot)).status, 201);
  }
  assert.equal((await browser()(await solved(), '07 123 456', robot)).reason, 'country');
  assert.equal(calls.length, before);
  for (const good of ['96176910051', '9613123456', '96181123456']) assert.ok(lebaneseMobile(good));
});

test('the SMS stop at the daily number, and per phone and connection', async (t) => {
  const before = texts().length, reasons = [];
  for (let i = 0; i < 4; i++) reasons.push((await browser()(await solved(), '76 300 005', robot)).reason);
  assert.deepEqual(reasons, ['sent', 'sent', 'sent', 'busy']);
  const same = [];
  for (let i = 0; i < 6; i++) same.push((await browser('10.4.0.1')(await solved(), '76 300 01' + i, robot)).reason);
  assert.deepEqual(same, ['sent', 'sent', 'sent', 'sent', 'sent', 'busy']);
  assert.equal(texts().length - before, 8);
  // A new day, without the setting: exactly the ten free ones.
  delete process.env.SAMA_SMS_DAILY;
  const tomorrow = Date.now() + 86400000;
  t.mock.timers.enable({ apis: ['Date'], now: tomorrow });
  const start = texts().length;
  for (let i = 0; i < 12; i++) await browser()(await solved(), '76 300 0' + (20 + i), robot);
  assert.equal(texts().length - start, 10);
  process.env.SAMA_SMS_DAILY = '1000';
});

test('when Google cannot send, the customer is told and no order slips through', async () => {
  const captcha = await solved();
  refuse = 'INVALID_PHONE_NUMBER : x';
  assert.equal((await browser()(captcha, '76 300 040', robot)).reason, 'unsent');
  refuse = 'BILLING_NOT_ENABLED';
  assert.equal((await browser()(captcha, '76 300 041', robot)).reason, 'busy');
  refuse = '';
  const place = browser();
  await place(captcha, '76 300 042', robot);
  offline = true;
  assert.equal((await place(captcha, '76 300 042', { phoneCode: CODE })).reason, 'busy');
  offline = false;
  assert.equal(await saved(captcha.seed), undefined);
  assert.equal((await place(captcha, '76 300 042', { phoneCode: CODE })).status, 201);
});

test('without the key it is off and orders arrive as before', async () => {
  delete process.env.SAMA_SMS_GOOGLE_KEY;
  const captcha = await solved();
  assert.equal(Object.hasOwn(captcha, 'check'), false);
  assert.equal((await browser()(captcha, '76 300 050')).status, 201);
  assert.equal(Object.hasOwn(await saved(captcha.seed), 'phoneVerified'), false);
});
