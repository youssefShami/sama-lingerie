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
const { default: catalog } = await import('../netlify/functions/catalog.mjs');
const { default: orders } = await import('../netlify/functions/orders.mjs');
const { setSetting } = await import('../netlify/lib/db.mjs');

const token = 'a'.repeat(64), origin = 'https://store.example';
await setSetting('accounts-v1', { revision: 'one', users: { admin1: {
  username: 'admin1', role: 'admin', staffId: 'admin1-id', discount: true,
  sessions: { [createHash('sha256').update(token).digest('hex')]: Date.now() + 9e6 }
} } });
const product = (more = {}) => ({
  id: 'set-1', cat: 'sleep', en: 'Set', ar: 'طقم', price: 20, img: '/img/main.webp', imgs: [], sizes: ['M'], colors: ['blush', 'navy'],
  colorImgs: { navy: '/img/navy.webp' }, ...more
});
const save = async row => {
  const { version = '' } = await (await catalog(new Request(origin + '/api/catalog'))).json();
  return catalog(new Request(origin + '/api/catalog', {
    method: 'PUT', headers: { origin, 'content-type': 'application/json', 'x-catalog-version': version, cookie: '__Secure-sama-session=admin1:' + token },
    body: JSON.stringify({ cats: [{ id: 'sleep', en: 'Sleep', ar: 'نوم' }], products: [row], deals: [], about: {}, colors: {
      blush: { en: 'Blush', ar: 'زهري', hex: '#F6D6DC' }, navy: { en: 'Navy', ar: 'كحلي', hex: '#2E3A59' }
    } })
  }));
};

test('a photo for each color is saved, checked and used on the order', async () => {
  assert.equal((await save(product())).status, 200);
  const live = await (await catalog(new Request(origin + '/api/catalog'))).json();
  assert.deepEqual(live.products[0].colorImgs, { navy: '/img/navy.webp' });
  for (const colorImgs of [{ red: '/img/navy.webp' }, { navy: 'javascript:alert(1)' }, { navy: '' }, ['/img/navy.webp']]) {
    assert.equal((await save(product({ colorImgs }))).status, 400);
  }

  const commerce = data.get('settings/commerce-v1') || [...data].find(([key]) => key.endsWith('commerce-v1'))[1];
  commerce.value.inventory['set-1'].quantity = 9;
  const photos = {};
  for (const color of ['blush', 'navy']) {
    const challenge = await (await orders(new Request(origin + '/api/orders?challenge=1'))).json();
    let nonce = 0;
    for (;; nonce++) {
      const hash = createHash('sha256').update(challenge.seed + nonce).digest();
      if (hash[0] === 0 && hash[1] < 2) break;
    }
    const placed = await orders(new Request(origin + '/api/orders', {
      method: 'POST', headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({ captcha: { ...challenge, nonce }, name: 'Test Person', phone: '76000001', address: 'Test street 1', items: [{ id: 'set-1', size: 'M', color, qty: 1 }] })
    }), { ip: '10.0.0.1' });
    assert.equal(placed.status, 201);
  }
  const { orders: list } = await (await orders(new Request(origin + '/api/orders', { headers: { cookie: '__Secure-sama-session=admin1:' + token } }))).json();
  for (const order of list) for (const item of order.items) photos[item.color] = item.img;
  assert.deepEqual(photos, { blush: '/img/main.webp', navy: '/img/navy.webp' });
});
