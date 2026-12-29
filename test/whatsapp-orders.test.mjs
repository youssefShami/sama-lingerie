import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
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
const { default: whatsapp } = await import('../netlify/functions/whatsapp.mjs');
const { setCatalog, getSetting, setSetting } = await import('../netlify/lib/db.mjs');
await setCatalog({ products: [{ id: 'item', en: 'Item', ar: 'قطعة', price: 10, img: 'x', sizes: ['M'], colors: [] }], colors: {}, about: {} });
Object.assign(process.env, {
  SAMA_PHONE_CHECK: 'message', SAMA_WHATSAPP_NUMBER: '+961 70 000 000', SAMA_WHATSAPP_PHONE_ID: '111',
  SAMA_WHATSAPP_APP_SECRET: 'app-secret', SAMA_WHATSAPP_VERIFY_TOKEN: 'verify-me', SAMA_WHATSAPP_TOKEN: 'test-token'
});
const answers = [];
mock.method(globalThis, 'fetch', async (address, options) => {
  assert.match(String(address), /^https:\/\/graph\.facebook\.com\/v[\d.]+\/111\/messages$/);
  const { to, text } = JSON.parse(options.body);
  answers.push({ to, text: text.body });
  return new Response('{}');
});

const url = 'https://store.example/api/orders';
async function solved() {
  const challenge = await (await orders(new Request(url + '?challenge=1'))).json();
  for (let nonce = 0; ; nonce++) {
    const hash = createHash('sha256').update(challenge.seed + nonce).digest();
    if (hash[0] === 0 && hash[1] < 2) return { ...challenge, nonce };
  }
}
let address = 0;
async function place(captcha, phone, extra = {}, ip = '10.2.0.' + ++address) {
  const response = await orders(new Request(url, {
    method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://store.example' },
    body: JSON.stringify({ captcha, name: 'Test Person', phone, address: 'Test street 1', items: [{ id: 'item', size: 'M', color: '', qty: 1 }], ...extra })
  }), { ip });
  return { status: response.status, ...await response.json() };
}
const state = async (seed) => (await orders(new Request(url + '?waiting=' + seed))).json();
const saved = async (id) => (await getSetting('commerce-v1'))?.orders?.[id];
const count = async () => Object.keys((await getSetting('commerce-v1'))?.orders || {}).length;
function event(from, body, { secret = 'app-secret', id = '111' } = {}) {
  const raw = JSON.stringify({ entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: id }, messages: [{ ...(from ? { from } : { user_id: 'LB.1' }), type: 'text', text: { body } }] } }] }] });
  return whatsapp(new Request('https://store.example/api/whatsapp', {
    method: 'POST', body: raw, headers: { 'x-hub-signature-256': 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex') }
  }));
}

test('an order reaches the store only after its WhatsApp message, once', async () => {
  const captcha = await solved();
  const first = await place(captcha, '76 200 001', { lang: 'ar' });
  assert.equal(first.status, 202);
  assert.equal(first.verify.number, '96170000000');
  assert.equal(await count(), 0, 'nothing in the dashboard yet');
  assert.equal((await state(captcha.seed)).state, 'waiting');
  assert.equal((await event('96176200001', 'مرحباً سما! أرجو تأكيد طلبي رقم ' + first.verify.ref)).status, 200);
  await event('96176200001', first.verify.ref);
  assert.equal(await count(), 1);
  const order = await saved(captcha.seed);
  assert.equal(order.phoneVerified, true);
  assert.equal(order.ref, first.verify.ref);
  assert.equal((await state(captcha.seed)).ref, first.verify.ref);
  assert.equal(answers.length, 1, 'a repeated message is not answered twice');
  assert.match(answers[0].text, /تم التأكيد/);
  assert.equal((await place(captcha, '76 200 001', { lang: 'ar' })).status, 200, 'a retry returns the same order');
  assert.doesNotMatch(JSON.stringify(await getSetting('login-waiting-orders-v1')), /Test street/, 'the waiting copy is gone');
});

test('a message from another number does not place the order', async () => {
  const captcha = await solved(), before = await count();
  const { verify } = await place(captcha, '76 200 002');
  await event('96176999999', verify.ref);
  assert.equal(await count(), before);
  assert.equal((await state(captcha.seed)).state, 'number');
  const fixed = await place(captcha, '76 999 999');
  assert.equal(fixed.verify.ref, verify.ref, 'the corrected order keeps its number');
  await event('96176999999', verify.ref.toLowerCase());
  assert.equal(await count(), before + 1);
});

test('a changed order replaces the waiting one', async () => {
  const old = await solved(), next = await solved(), before = await count();
  const { verify } = await place(old, '76 200 003');
  assert.equal((await place(next, '76 200 003', { replaces: old.seed })).status, 202);
  await event('96176200003', verify.ref);
  assert.equal(await count(), before, 'the old version can no longer arrive');
  assert.equal((await state(old.seed)).state, 'expired');
  // The message arrives while the customer is still editing: the new version returns the saved order.
  const late = await solved(), edited = await solved();
  const waiting = await place(late, '76 200 004');
  await event('96176200004', waiting.verify.ref);
  const result = await place(edited, '76 200 004', { replaces: late.seed });
  assert.equal(result.status, 200);
  assert.equal(result.ref, waiting.verify.ref);
  assert.equal(await count(), before + 1);
});

test('a hidden phone number is accepted but shown as not verified', async () => {
  const captcha = await solved();
  const { verify } = await place(captcha, '76 200 005');
  await event('', verify.ref);
  assert.equal((await saved(captcha.seed)).phoneVerified, false);
});

test('an item that sells out while waiting is reported', async () => {
  const captcha = await solved();
  const { verify } = await place(captcha, '76 200 006');
  const commerce = await getSetting('commerce-v1');
  await setSetting('commerce-v1', { ...commerce, inventory: { ...commerce.inventory, item: { quantity: 0 } } });
  await event('96176200006', verify.ref);
  assert.equal((await state(captcha.seed)).state, 'stock');
  assert.equal(await saved(captcha.seed), undefined);
  await setSetting('commerce-v1', { ...await getSetting('commerce-v1'), inventory: {} });
});

test('only signed messages for this number count, and only Meta can connect', async () => {
  const captcha = await solved();
  const { verify } = await place(captcha, '76 200 007');
  assert.equal((await event('96176200007', verify.ref, { secret: 'guess' })).status, 401);
  assert.equal((await event('96176200007', verify.ref, { id: '222' })).status, 200);
  assert.equal((await event('96176200007', 'hello')).status, 200);
  assert.equal(await saved(captcha.seed), undefined);
  const connect = (token) => whatsapp(new Request('https://store.example/api/whatsapp?hub.mode=subscribe&hub.challenge=12345&hub.verify_token=' + token));
  assert.equal(await (await connect('verify-me')).text(), '12345');
  assert.equal((await connect('wrong')).status, 403);
});

test('a waiting order expires, and editing never uses up the hourly limit', async (t) => {
  const captcha = await solved();
  let last;
  for (let i = 0; i < 8; i++) last = await place(captcha, '76 200 008', { notes: 'v' + i });
  assert.equal(last.status, 202);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 61 * 60 * 1000);
  assert.equal((await state(captcha.seed)).state, 'expired');
  await event('96176200008', last.verify.ref);
  assert.equal(await saved(captcha.seed), undefined);
});

test('messages delivered by Kapso place the order, alone or in a batch', async () => {
  const send = (body, { secret = 'app-secret' } = {}) => {
    const raw = JSON.stringify(body);
    return whatsapp(new Request('https://store.example/api/whatsapp', {
      method: 'POST', body: raw, headers: { 'x-webhook-signature': createHmac('sha256', secret).update(raw).digest('hex') }
    }));
  };
  const item = (from, body, direction = 'inbound', id = '111') =>
    ({ message: { type: 'text', from, text: { body }, kapso: { direction } }, conversation: { phone_number: from }, phone_number_id: id });
  const one = await solved(), two = await solved();
  const first = await place(one, '76 200 010'), second = await place(two, '76 200 011');
  assert.equal((await send(item('96176200010', first.verify.ref), { secret: 'guess' })).status, 401);
  assert.equal((await send(item('96176200010', first.verify.ref, 'outbound'))).status, 200);
  assert.equal((await send(item('96176200010', first.verify.ref, 'inbound', '222'))).status, 200);
  assert.equal(await saved(one.seed), undefined);
  assert.equal((await send(item('96176200010', first.verify.ref))).status, 200);
  assert.equal((await saved(one.seed)).phoneVerified, true);
  assert.equal((await send({ type: 'whatsapp.message.received', batch: true, data: [item('+96176200011', 'hi'), item('+96176200011', second.verify.ref)] })).status, 200);
  assert.equal((await saved(two.seed)).phoneVerified, true);
});

test('the connection can be tested before the check is switched on', async () => {
  process.env.SAMA_PHONE_CHECK = '';
  assert.equal((await event('96176200012', 'hello')).status, 200);
  assert.equal((await place(await solved(), '76 200 012')).status, 201, 'customers notice nothing');
  process.env.SAMA_PHONE_CHECK = 'message';
});

test('a missing setting turns it off, so orders still arrive', async () => {
  delete process.env.SAMA_WHATSAPP_APP_SECRET;
  assert.equal((await place(await solved(), '76 200 009')).status, 201);
  assert.equal((await event('96176200009', 'x')).status, 404);
});
