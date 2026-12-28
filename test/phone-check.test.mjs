import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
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
const { internationalPhone } = await import('../netlify/lib/phone-check.mjs');
const { setCatalog, getSetting } = await import('../netlify/lib/db.mjs');
await setCatalog({ products: [{ id: 'none', en: 'Item', ar: 'قطعة', price: 10, img: 'x', sizes: ['M'], colors: [] }], colors: {}, about: {} });

const sent = [];
let whatsapp = 200;
mock.method(globalThis, 'fetch', async (address, options) => {
  assert.match(String(address), /^https:\/\/graph\.facebook\.com\/v[\d.]+\/111\/messages$/);
  assert.equal(options.headers.authorization, 'Bearer test-token');
  const body = JSON.parse(options.body);
  sent.push({ to: body.to, lang: body.template.language.code, code: body.template.components[0].parameters[0].text });
  assert.equal(body.template.components[1].parameters[0].text, sent.at(-1).code);
  return new Response(whatsapp === 200 ? '{}' : '{"error":{"code":131026}}', { status: whatsapp });
});
mock.method(console, 'error', () => {});
const turnOn = (value = 'on') => Object.assign(process.env, {
  SAMA_PHONE_CHECK: value, SAMA_WHATSAPP_PHONE_ID: '111', SAMA_WHATSAPP_TOKEN: 'test-token', SAMA_WHATSAPP_TEMPLATE: 'order_code'
});

const url = 'https://store.example/api/orders';
async function solved() {
  const challenge = await (await orders(new Request(url + '?challenge=1'))).json();
  for (let nonce = 0; ; nonce++) {
    const hash = createHash('sha256').update(challenge.seed + nonce).digest();
    if (hash[0] === 0 && hash[1] < 2) return { ...challenge, nonce };
  }
}
async function place(captcha, phone, extra = {}, ip = '10.1.0.1') {
  const response = await orders(new Request(url, {
    method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://store.example' },
    body: JSON.stringify({ captcha, name: 'Test Person', phone, address: 'Test street 1', items: [{ id: 'none', size: 'M', color: '', qty: 1 }], ...extra })
  }), { ip });
  return { status: response.status, ...await response.json() };
}
const saved = async (id) => (await getSetting('commerce-v1'))?.orders?.[id];
const wrong = (code) => String((Number(code) + 1) % 1000000).padStart(6, '0');

test('phone numbers are written the way WhatsApp needs them', () => {
  for (const phone of ['76 910 051', '076910051', '+961 76 910 051', '0096176910051']) assert.equal(internationalPhone(phone), '96176910051');
  assert.equal(internationalPhone('03 123 456'), '9613123456');
  assert.equal(internationalPhone('+33 6 12 34 56 78'), '33612345678');
});

test('without the setting, or with a missing one, orders work as before', async () => {
  const plain = await solved();
  assert.equal((await place(plain, '76100000')).status, 201);
  assert.equal(Object.hasOwn(await saved(plain.seed), 'phoneVerified'), false);
  turnOn(); delete process.env.SAMA_WHATSAPP_TOKEN;
  assert.equal((await place(await solved(), '76100000')).status, 201);
  assert.equal(sent.length, 0);
});

test('an order is saved only after the right code, and a retry sends nothing more', async () => {
  turnOn();
  const captcha = await solved();
  const asked = await place(captcha, '76100001', { lang: 'ar' });
  assert.deepEqual([asked.status, asked.code, asked.reason, asked.phone], [403, 'verify_phone', 'sent', '+96176100001']);
  assert.equal(JSON.stringify(asked).includes(sent[0].code), false, 'the code never reaches the browser');
  assert.deepEqual([sent.length, sent[0].to, sent[0].lang], [1, '96176100001', 'ar']);
  assert.equal(await saved(captcha.seed), undefined);
  assert.equal((await place(captcha, '76100001', { lang: 'ar', phoneResend: true })).reason, 'sent');
  assert.equal(sent.length, 1, 'a new code waits a minute');
  assert.equal((await place(captcha, '76100001', { lang: 'ar', phoneCode: wrong(sent[0].code) })).reason, 'wrong');
  assert.equal((await place(captcha, '76100001', { lang: 'ar', phoneCode: '12' })).reason, 'wrong');
  assert.equal((await place(captcha, '76100001', { lang: 'ar', phoneCode: sent[0].code })).status, 201);
  assert.equal((await saved(captcha.seed)).phoneVerified, true);
  assert.equal((await place(captcha, '76100001', { lang: 'ar', phoneCode: sent[0].code })).status, 200);
  assert.equal(sent.length, 1);
});

test('a code is useless for another number or checkout, and after five wrong tries', async () => {
  const captcha = await solved(), other = await solved();
  await place(captcha, '76100002');
  const code = sent.at(-1).code;
  assert.equal((await place(captcha, '76100003', { phoneCode: code })).status, 403);
  assert.equal((await place(other, '76100002', { phoneCode: code })).status, 403);
  const reasons = [];
  for (let i = 0; i < 5; i++) reasons.push((await place(captcha, '76100002', { phoneCode: wrong(code) })).reason);
  assert.deepEqual(reasons, ['wrong', 'wrong', 'wrong', 'wrong', 'expired']);
  assert.equal((await place(captcha, '76100002', { phoneCode: code })).reason, 'expired');
});

test('a customer without a code can still order, marked as not verified', async () => {
  const captcha = await solved();
  assert.equal((await place(captcha, '76100004', { phoneSkip: true })).status, 403, 'not before a code was asked for');
  assert.equal((await place(captcha, '76100004', { phoneSkip: true })).status, 201);
  assert.equal((await saved(captcha.seed)).phoneVerified, false);
  whatsapp = 400;
  const failed = await solved();
  assert.equal((await place(failed, '76100005')).reason, 'unsent');
  assert.equal((await place(failed, '76100005', { phoneSkip: true })).status, 201);
  whatsapp = 200;
});

test('codes are limited per phone and per day', async () => {
  let before = sent.length;
  const reasons = [];
  for (let i = 0; i < 6; i++) reasons.push((await place(await solved(), '76100006', {}, '10.1.0.2')).reason);
  assert.deepEqual(reasons, ['sent', 'sent', 'sent', 'sent', 'sent', 'unsent']);
  assert.equal(sent.length - before, 5);
  process.env.SAMA_PHONE_DAILY_CODES = '1'; before = sent.length;
  assert.equal((await place(await solved(), '76100007', {}, '10.1.0.3')).reason, 'unsent');
  assert.equal(sent.length, before);
});

test('staff can mark an order verified and undo it, and nothing else', async () => {
  delete process.env.SAMA_PHONE_CHECK;
  const captcha = await solved();
  assert.equal((await place(captcha, '76100008', {}, '10.1.0.4')).status, 201);
  const token = 'b'.repeat(64), sessions = { [createHash('sha256').update(token).digest('hex')]: Date.now() + 3600000 };
  const { setSetting } = await import('../netlify/lib/db.mjs');
  await setSetting('accounts-v1', { revision: randomUUID(), users: { employee1: { username: 'employee1', role: 'employee', staffId: 'e', sessions } } });
  const patch = async (body, cookie = '__Secure-sama-session=employee1:' + token) => {
    const response = await orders(new Request(url, { method: 'PATCH', headers: { 'content-type': 'application/json', origin: 'https://store.example', cookie }, body: JSON.stringify(body) }), {});
    return { status: response.status, ...await response.json() };
  };
  assert.equal((await patch({ action: 'verify', id: captcha.seed, verified: true }, '')).status, 401);
  assert.equal((await patch({ action: 'verify', id: captcha.seed })).status, 400);
  assert.equal((await patch({ action: 'verify', id: 'f'.repeat(24), verified: true })).status, 404);
  const marked = await patch({ action: 'verify', id: captcha.seed, verified: true });
  assert.deepEqual([marked.status, marked.order.phoneVerified, marked.order.verifiedBy, marked.order.status], [200, true, 'employee1', 'new']);
  const undone = await patch({ action: 'verify', id: captcha.seed, verified: false });
  assert.deepEqual([undone.order.phoneVerified, undone.order.verifiedBy], [false, undefined]);
  assert.equal((await patch({ id: captcha.seed, status: 'confirmed', expected: 'new' })).status, 403);
  assert.equal((await patch({ action: 'return', id: captcha.seed })).status, 403);
});
