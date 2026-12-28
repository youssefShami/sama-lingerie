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
const { overLimit } = await import('../netlify/lib/limits.mjs');

const url = 'https://store.example/api/orders';
async function solved() {
  const challenge = await (await orders(new Request(url + '?challenge=1'))).json();
  for (let nonce = 0; ; nonce++) {
    const hash = createHash('sha256').update(challenge.seed + nonce).digest();
    if (hash[0] === 0 && hash[1] < 2) return { ...challenge, nonce };
  }
}
const place = (captcha, phone, ip) => orders(new Request(url, {
  method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://store.example' },
  body: JSON.stringify({ captcha, name: 'Test Person', phone, address: 'Test street 1', items: [{ id: 'none', size: 'M', color: '', qty: 1 }] })
}), { ip });

test('a window allows the set number of uses, then opens again when it ends', async () => {
  for (let i = 0; i < 3; i++) assert.equal(await overLimit('unit', 'a', 3, 60), false);
  assert.equal(await overLimit('unit', 'a', 3, 60), true);
  assert.equal(await overLimit('unit', 'b', 3, 60), false);
  assert.equal(await overLimit('unit', 'c', 1, -1), false);
  assert.equal(await overLimit('unit', 'c', 1, -1), false);
});

test('an order that fails its checks does not use up the limit', async () => {
  for (let i = 0; i < 7; i++) assert.equal((await place(await solved(), '76000001', '10.0.0.1')).status, 400);
  assert.equal([...data.keys()].filter(key => key.includes('login-order')).length, 0);
});

test('orders are limited by phone, however it is written, and by address', async () => {
  const catalog = { products: [{ id: 'none', en: 'Item', ar: 'قطعة', price: 10, img: 'x', sizes: ['M'], colors: [] }], colors: {}, about: {} };
  const { setCatalog, putCatalog } = await import('../netlify/lib/db.mjs').then(db => ({ setCatalog: db.setCatalog, putCatalog: db.putCatalog }));
  const save = setCatalog || putCatalog;
  if (save) await save(catalog); else data.set('catalog/catalog', { value: catalog, etag: '1' });
  const first = await solved();
  const statuses = [];
  statuses.push((await place(first, '76000002', '10.0.0.2')).status);
  assert.equal((await place(first, '76000002', '10.0.0.2')).status, 200, 'a retry of the same order returns its receipt');
  for (const phone of ['+961 76 000 002', '0096176000002', '76-000-002', '76000002']) statuses.push((await place(await solved(), phone, '10.0.0.2')).status);
  assert.deepEqual(statuses, [201, 201, 201, 201, 201]);
  const blocked = await place(await solved(), '76000002', '10.0.0.3');
  assert.equal(blocked.status, 429);
  assert.equal((await blocked.json()).code, 'limit');
  for (let i = 0; i < 5; i++) assert.equal((await place(await solved(), '7100000' + i, '10.0.0.2')).status, 201);
  assert.equal((await place(await solved(), '71000009', '10.0.0.2')).status, 429, 'the eleventh order from one address');
  assert.equal((await place(await solved(), '71000009', '10.0.0.4')).status, 201, 'another address is not affected');
});
