import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { randomUUID, createHash } from 'node:crypto';

const stores = new Map();
function getStore({ name }) {
  if (!stores.has(name)) stores.set(name, new Map());
  const records = stores.get(name);
  const write = (key, value, options = {}) => {
    const row = records.get(key);
    if (options.onlyIfNew && row || options.onlyIfMatch && options.onlyIfMatch !== row?.etag) return { modified: false };
    records.set(key, { value, etag: randomUUID(), metadata: options.metadata || {} });
    return { modified: true };
  };
  const read = async (row, options) => {
    if (!row) return null;
    if (options?.type === 'json') return JSON.parse(row.value);
    if (options?.type === 'arrayBuffer') return new Blob([row.value]).arrayBuffer();
    return row.value;
  };
  return {
    async get(key, options) {
      return read(records.get(key), options);
    },
    async getWithMetadata(key, options) {
      const row = records.get(key);
      return row ? { data: await read(row, options), etag: row.etag, metadata: row.metadata } : null;
    },
    async getMetadata(key) { return records.get(key)?.metadata || null; },
    async list({ prefix = '' } = {}) {
      return { blobs: [...records.keys()].filter(key => key.startsWith(prefix)).map(key => ({ key })) };
    },
    async delete(key) { records.delete(key); },
    async set(key, value, options) { return write(key, value, options); },
    async setJSON(key, value, options) { return write(key, JSON.stringify(value), options); }
  };
}
mock.module('@netlify/blobs', { exports: { getStore } });
const { default: register } = await import('../netlify/functions/register.mjs');
const { default: receipts } = await import('../netlify/functions/register-receipt.mjs');
const { default: inventory } = await import('../netlify/functions/inventory.mjs');
const { default: orders } = await import('../netlify/functions/orders.mjs');
const { setSetting, getSetting } = await import('../netlify/lib/db.mjs');
const { placeOrder } = await import('../netlify/lib/commerce.mjs');

const admin = { username: 'admin1', staffId: 'owner-id', role: 'admin', canDiscount: true };
const clerk = { username: 'employee1', staffId: 'clerk-id', role: 'employee', canDiscount: true };
const catalog = {
  colors: { red: { en: 'Red', ar: 'أحمر', hex: '#c00' }, ink: { en: 'Black', ar: 'أسود', hex: '#111' } },
  products: [
    { id: 'robe', en: 'Robe', ar: 'روب', price: 25, sizes: ['S', 'M'], colors: ['red', 'ink'], stock: true },
    { id: 'mask', en: 'Mask', ar: 'قناع', price: 10, sizes: ['One size'], colors: ['ink'], stock: true }
  ]
};
async function call(handler, path, method = 'GET', body, actor = admin) {
  const response = await handler(new Request('https://example.test/api/' + path, {
    method, ...(body ? { body: JSON.stringify(body) } : {}),
    headers: { 'content-type': 'application/json', ...(actor ? { cookie: '__Secure-sama-session=' + actor.username + ':' + 'a'.repeat(64) } : {}) }
  }), { params: {} });
  return { status: response.status, ...(await response.json()) };
}
const stock = (body, actor) => call(inventory, 'inventory', 'PATCH', { requestId: randomUUID(), ...body }, actor);
const shop = () => call(inventory, 'inventory?availability', 'GET', undefined, null);
const saved = async (id) => (await getSetting('commerce-v1')).inventory[id];
async function fixtures(robe = { quantity: 5, barcode: '' }) {
  await setSetting('commerce-v1', { revision: randomUUID(), inventory: { robe, mask: { quantity: 4, barcode: '' } }, orders: {} });
  await getStore({ name: 'sama' }).setJSON('catalog', catalog);
  const hash = createHash('sha256').update('a'.repeat(64)).digest('hex');
  await setSetting('accounts-v1', { revision: randomUUID(), users: Object.fromEntries([admin, clerk].map(actor => [actor.username, {
    ...actor, discount: actor.canDiscount, sessions: { [hash]: Date.now() + 360000 }
  }])) });
}
const counted = () => fixtures({ quantity: 6, barcode: '', variants: { 'S|red': 1, 'S|ink': 0, 'M|red': 2, 'M|ink': 3 } });
async function sell(items, actor = clerk, tender = total => ({ cashCents: total })) {
  // A refused payment leaves the cashier's sale open. Start each sale from an empty counter.
  const state = await getSetting('commerce-v1');
  if (state.posDrafts?.[actor.staffId]) { delete state.posDrafts[actor.staffId]; await setSetting('commerce-v1', state); }
  const put = await call(register, 'register', 'PUT', { id: randomUUID(), version: 0, items }, actor);
  assert.equal(put.status, 200, put.error);
  const total = put.draft.items.reduce((sum, item) => sum + item.qty * item.unitCents - Math.round(item.qty * item.unitCents * item.discount / 10000), 0);
  return call(register, 'register', 'POST', { action: 'cash', id: put.draft.id, version: put.draft.version, expectedCents: total, ...tender(total) }, actor);
}
const line = (size, color, qty = 1, discount = 0) => ({ id: 'robe', size, color, qty, discount, unitCents: 2500 });
const online = (id, items, status = 'new') => placeOrder({ id, ref: 'SM-' + id, status, name: 'Test', total: 25, created_at: new Date().toISOString(),
  items: { lines: items.map(item => ({ price: 25, name_en: 'Robe', color_en: 'Red', ...item })), subtotalCents: 2500, deliveryFeeCents: 0, deliveryZone: 'saida' } });
const move = (id, status, expected) => call(orders, 'orders', 'PATCH', { id, status, expected });

test('products keep selling by total until an admin counts each size and color', async () => {
  await fixtures();
  assert.equal((await online('a'.repeat(24), [{ id: 'robe', size: 'S', color: 'red', qty: 1 }])).error, undefined);
  assert.deepEqual((await shop()).variants, {});
  const counts = { 'S|red': 1, 'S|ink': 0, 'M|red': 2, 'M|ink': 3 };
  assert.equal((await stock({ id: 'robe', counts, expected: 5 }, clerk)).status, 403);
  assert.equal((await stock({ id: 'robe', counts, expected: 4 })).status, 409);
  assert.equal((await stock({ id: 'robe', counts: { 'XL|red': 1 }, expected: 5 })).status, 409);
  assert.equal((await stock({ id: 'robe', counts: { 'S|red': -1 }, expected: 5 })).status, 400);
  const done = await stock({ id: 'robe', counts, expected: 5 });
  assert.equal(done.product.quantity, 6);
  const view = await shop();
  assert.deepEqual(view.available, { robe: 5, mask: 4 });
  assert.deepEqual(view.variants.robe, { 'S|red': 0, 'S|ink': 0, 'M|red': 2, 'M|ink': 3 });
  assert.equal((await stock({ id: 'robe', add: 2 })).status, 409);
  const requestId = randomUUID();
  for (let i = 0; i < 2; i++) assert.equal((await stock({ id: 'robe', addCounts: { 'S|ink': 4 }, requestId })).product.quantity, 10);
  assert.equal((await stock({ id: 'robe', single: true })).product.quantity, 10);
  assert.equal((await saved('robe')).variants, undefined);
});

test('a size that is out cannot be sold online or at the register, and concurrent buyers cannot share the last one', async () => {
  await counted();
  const conflict = await online('b'.repeat(24), [{ id: 'robe', size: 'S', color: 'ink', qty: 1 }]);
  assert.deepEqual([conflict.code, conflict.size, conflict.color, conflict.available], ['stock', 'S', 'ink', 0]);
  const [first, second] = await Promise.all([sell([line('S', 'red')], clerk), sell([line('S', 'red')], admin)]);
  assert.deepEqual([first.status, second.status].sort(), [200, 409]);
  assert.equal((await sell([{ id: 'robe', qty: 1, discount: 0, unitCents: 2500 }])).status, 409);
  const mixed = await sell([line('M', 'red', 2), line('M', 'ink')]);
  assert.equal(mixed.status, 200);
  assert.equal(mixed.sale.lines[1].option, 'M / Black');
  assert.deepEqual(await saved('robe').then(({ quantity, variants }) => ({ quantity, variants })),
    { quantity: 2, variants: { 'S|red': 0, 'S|ink': 0, 'M|red': 0, 'M|ink': 2 } });
  const twice = [line('M', 'ink'), line('M', 'ink')];
  assert.equal((await call(register, 'register', 'PUT', { id: randomUUID(), version: 0, items: twice })).status, 400);
});

test('confirming and cancelling an online order moves the right size and color', async () => {
  await counted();
  const id = 'c'.repeat(24);
  await online(id, [{ id: 'robe', size: 'M', color: 'red', qty: 2 }]);
  assert.equal((await sell([line('M', 'red')])).status, 409);
  await move(id, 'confirmed', 'new');
  assert.equal((await saved('robe')).variants['M|red'], 0);
  await move(id, 'cancelled', 'confirmed');
  assert.deepEqual([(await saved('robe')).variants['M|red'], (await saved('robe')).quantity], [2, 6]);
});

test('register returns refund what was paid, restock once, and lower the store totals', async () => {
  await counted();
  const { sale } = await sell([line('M', 'ink', 3, 1000)]);
  assert.equal(sale.totalCents, 6750);
  const give = (qty, refundCents, extra = {}, actor = admin) => call(register, 'register', 'POST',
    { action: 'return', id: sale.id, requestId: randomUUID(), lines: [{ index: 0, qty }], refundCents, restock: true, reason: 'Wrong size', ...extra }, actor);
  assert.equal((await give(1, 2250, {}, clerk)).status, 403);
  assert.equal((await give(1, 2251)).status, 400);
  const requestId = randomUUID();
  for (let i = 0; i < 2; i++) {
    const back = await give(1, 2250, { requestId });
    assert.deepEqual([back.status, back.sale.refundCents, back.sale.lines[0].returned], [200, 2250, 1]);
  }
  assert.equal((await saved('robe')).variants['M|ink'], 1);
  assert.equal((await give(3, 0)).status, 409);
  assert.equal((await give(1, 0, { restock: false })).sale.lines[0].returned, 2);
  assert.equal((await saved('robe')).variants['M|ink'], 1);
  const day = sale.day;
  const history = await call(register, `register?view=history&period=${day}&month=${day.slice(0, 7)}&page=1`);
  assert.deepEqual([history.total.cents, history.total.refundCents, history.report.today.cents], [4500, 2250, 4500]);
  assert.equal(history.report.best.qty, 1);
  assert.equal(history.invoices[0].refundCents, 2250);
  const receipt = await receipts(new Request('https://example.test/api/register-receipt/' + sale.id + '?format=txt', {
    headers: { cookie: '__Secure-sama-session=admin1:' + 'a'.repeat(64) } }), { params: { id: sale.id } });
  assert.match(await receipt.text(), /Robe · M \/ Black[\s\S]*Refunded: −\$22\.50/);
});

test('only delivered online orders can be returned, and never more than was bought', async () => {
  await counted();
  const id = 'd'.repeat(24);
  await online(id, [{ id: 'robe', size: 'M', color: 'red', qty: 2 }]);
  const give = (qty, refundCents) => call(orders, 'orders', 'PATCH',
    { action: 'return', id, requestId: randomUUID(), lines: [{ index: 0, qty }], refundCents, restock: true, reason: '' });
  assert.equal((await give(1, 2500)).status, 409);
  await move(id, 'confirmed', 'new'); await move(id, 'delivered', 'confirmed');
  const { order } = await give(1, 2500);
  assert.equal(order.returns[0].refundCents, 2500);
  assert.equal(order.returns[0].staffId, undefined);
  assert.equal((await saved('robe')).variants['M|red'], 1);
  assert.equal((await give(2, 0)).status, 409);
  assert.equal((await give(1, 2500)).status, 200);
  assert.deepEqual([(await saved('robe')).variants['M|red'], (await saved('robe')).quantity], [2, 6]);
});

test('using the dashboard keeps a sign-in going, and an ended one is never brought back', async () => {
  await fixtures();
  const { default: auth } = await import('../netlify/functions/auth.mjs');
  const hash = createHash('sha256').update('a'.repeat(64)).digest('hex'), HOUR = 3600000;
  const edit = async (change) => { const state = await getSetting('accounts-v1'); change(state.users); await setSetting('accounts-v1', { ...state, revision: randomUUID() }); };
  const open = async (name) => {
    const response = await auth(new Request('https://example.test/api/auth', { headers: { cookie: '__Secure-sama-session=' + name + ':' + 'a'.repeat(64) } }), {});
    return { user: (await response.json()).user?.username, cookie: response.headers.get('set-cookie') };
  };
  const left = async (name) => ((await getSetting('accounts-v1')).users[name].sessions[hash] - Date.now()) / HOUR;

  const first = await open('employee1');
  assert.equal(first.user, 'employee1');
  assert.match(first.cookie, /^__Secure-sama-session=employee1:a{64}; Max-Age=604800; Path=\/api; HttpOnly; Secure; SameSite=Strict$/);
  assert.ok(await left('employee1') > 167);
  assert.equal((await open('employee1')).cookie, null, 'a sign-in renewed just now is not written again');

  await edit(users => { users.superadmin = { username: 'superadmin', role: 'superadmin', staffId: 'o', sessions: { [hash]: Date.now() + HOUR } }; });
  assert.match((await open('superadmin')).cookie, /Max-Age=28800;/);
  assert.ok(Math.abs(await left('superadmin') - 8) < 0.1, 'the owner account keeps the short limit');

  await edit(users => { users.employee1.sessions[hash] = Date.now() - 1; users.admin1.sessions = {}; });
  assert.deepEqual([await open('employee1'), await open('admin1')], [{ user: undefined, cookie: null }, { user: undefined, cookie: null }]);
});

test('low stock follows the store levels, the product level, and hidden or uncounted products', async () => {
  await counted();
  const staff = await call(inventory, 'inventory', 'GET', undefined, clerk);
  assert.equal(staff.lowStock, undefined);
  assert.ok(staff.products.length && staff.products.every(product => !('low' in product) && !('lowAt' in product)), 'only admins receive low-stock alerts');
  const list = async () => Object.fromEntries((await call(inventory, 'inventory')).products
    .map(product => [product.id, product.low.map(row => (row.option || 'all') + ':' + row.available)]));
  assert.deepEqual(await list(), { robe: ['S / Red:1', 'S / Black:0'], mask: [] });
  assert.equal((await stock({ levels: { product: 4, variant: 0 } }, clerk)).status, 403);
  assert.equal((await stock({ levels: { product: 4, variant: 0 } })).status, 200);
  assert.deepEqual(await list(), { robe: ['S / Black:0'], mask: ['all:4'] });
  assert.equal((await stock({ id: 'mask', lowAt: 2 })).product.lowAt, 2);
  assert.deepEqual((await list()).mask, []);
  assert.equal((await stock({ id: 'mask', lowAt: null })).product.lowAt, null);
  await getStore({ name: 'sama' }).setJSON('catalog', { ...catalog, products: catalog.products.map(product => ({ ...product, hidden: true })) });
  assert.deepEqual(await list(), { robe: [], mask: [] });
});

test('a removed color keeps its counted units visible to staff but not on alert', async () => {
  await counted();
  await getStore({ name: 'sama' }).setJSON('catalog', { ...catalog, products: catalog.products.map(product => ({ ...product, colors: ['ink'] })) });
  const robe = (await call(inventory, 'inventory')).products.find(product => product.id === 'robe');
  assert.deepEqual(robe.variants.filter(row => !row.listed).map(row => row.key).sort(), ['M|red', 'S|red']);
  assert.deepEqual(robe.low.map(row => row.option), ['S / Black']);
  assert.equal((await stock({ id: 'robe', counts: { 'S|red': 0, 'M|red': 0 }, expected: 6 })).product.quantity, 3);
});

test('an admin sets the exchange rate, and the register takes dollars, pounds or both', async () => {
  await fixtures();
  const post = (body, actor = admin) => call(register, 'register', 'POST', body, actor);
  const robe = [{ id: 'robe', qty: 1, discount: 0, unitCents: 2500 }];
  assert.equal((await call(register, 'register')).rate, null);
  assert.equal((await sell(robe, clerk, () => ({ cashCents: 0, cashLbp: 2238000, rate: 89500 }))).code, 'rate');
  assert.equal((await post({ action: 'rate', lbpPerUsd: 89500 }, clerk)).status, 403);
  assert.equal((await post({ action: 'rate', lbpPerUsd: 895 })).status, 400);
  await post({ action: 'rate', lbpPerUsd: 90000 });
  const set = await post({ action: 'rate', lbpPerUsd: 89500 });
  assert.deepEqual([set.rate.lbpPerUsd, set.rate.by, set.rate.history.map(entry => entry.lbpPerUsd)], [89500, 'admin1', [89500, 90000]]);
  const seen = (await call(register, 'register?view=summary', 'GET', undefined, clerk)).rate;
  assert.deepEqual([seen.lbpPerUsd, seen.history], [89500, undefined]);

  // $25 is LBP 2,237,500, so LBP 2,238,000 is due and one note less is not enough.
  assert.equal((await sell(robe, clerk, () => ({ cashCents: 0, cashLbp: 2237000, rate: 89500 }))).status, 400);
  const stale = await sell(robe, clerk, () => ({ cashCents: 0, cashLbp: 2250000, rate: 90000 }));
  assert.deepEqual([stale.status, stale.code, stale.rate.lbpPerUsd], [409, 'rate', 89500]);
  const pounds = await sell(robe, clerk, () => ({ cashCents: 0, cashLbp: 2238000, rate: 89500 }));
  assert.deepEqual([pounds.status, pounds.sale.cashLbp, pounds.sale.changeCents, pounds.sale.rate], [200, 2238000, 0, 89500]);
  const mixed = await sell(robe, clerk, () => ({ cashCents: 2000, cashLbp: 500000, rate: 89500, changeIn: 'lbp' }));
  assert.deepEqual([mixed.sale.changeCents, mixed.sale.changeIn, mixed.sale.changeLbp], [58, 'lbp', 51000]);
  const dollars = await sell(robe, clerk, () => ({ cashCents: 3000 }));
  assert.deepEqual([dollars.sale.changeCents, dollars.sale.cashLbp, dollars.sale.rate], [500, undefined, 89500]);

  const text = async (sale) => (await receipts(new Request('https://example.test/api/register-receipt/' + sale.id + '?format=txt', {
    headers: { cookie: '__Secure-sama-session=admin1:' + 'a'.repeat(64) } }), { params: { id: sale.id } })).text();
  assert.match(await text(mixed.sale), /Total in LBP: LBP 2,238,000\nRate: \$1 = LBP 89,500\nCash received: \$20\.00\nReceived in LBP: LBP 500,000\nChange: LBP 51,000\n\s*Total paid: \$25\.00\s*$/);
  assert.match(await text(pounds.sale), /Rate: \$1 = LBP 89,500\nReceived in LBP: LBP 2,238,000\nChange: \$0\.00/);
  const day = dollars.sale.day;
  const history = await call(register, `register?view=history&period=${day}&month=${day.slice(0, 7)}&page=1`);
  assert.deepEqual([history.total.cents, history.taken], [7500, { usdCents: 4500, lbp: 2687000 }]);
  assert.equal((await call(register, `register?view=history&period=${day}&month=${day.slice(0, 7)}&page=1`, 'GET', undefined, clerk)).taken, undefined);
});

test('a sale made without internet is recorded once, as it happened, and flags what needs checking', async () => {
  await counted();
  const send = (body, actor = clerk) => call(register, 'register', 'POST', { action: 'offline', staffId: actor.staffId, ...body }, actor);
  const soldAt = new Date(Date.now() - 3600000).toISOString();
  const item = { id: 'robe', size: 'M', color: 'red', qty: 1, discount: 0, unitCents: 2500, name: 'Robe' };
  const sale = { id: randomUUID(), items: [item], expectedCents: 2500, cashCents: 3000, soldAt };

  // The cashier's saved draft of the same sale is closed too, so the next sale can start.
  assert.equal((await call(register, 'register', 'PUT', { id: sale.id, version: 0, items: [item] }, clerk)).status, 200);
  const sent = await Promise.all([send(sale), send(sale)]);
  assert.deepEqual(sent.map(result => result.status), [200, 200]);
  assert.deepEqual([sent[0].sale.createdAt, sent[0].sale.offline, sent[0].sale.changeCents, sent[0].sale.review], [soldAt, true, 500, undefined]);
  assert.equal((await send(sale)).summary.month.count >= 0, true);
  assert.deepEqual([(await saved('robe')).quantity, (await saved('robe')).variants['M|red']], [5, 1]);
  assert.equal((await call(register, 'register', 'GET', undefined, clerk)).draft, null);

  // More sold than counted, and at an older price: recorded, never below zero, and an admin sees why.
  const odd = { ...sale, id: randomUUID(), items: [{ ...item, qty: 3, unitCents: 2000 }], expectedCents: 6000, cashCents: 6000 };
  const oddResult = await send(odd);
  assert.deepEqual([oddResult.status, oddResult.sale.review], [200, undefined], 'the cashier is not shown the review notes');
  assert.deepEqual([(await saved('robe')).quantity, (await saved('robe')).variants['M|red']], [4, 0]);
  const review = (await call(register, 'register?view=invoice&id=' + odd.id)).sale.review;
  assert.equal(review.length, 2);
  assert.match(review.join(' '), /price is now \$25.*2 more sold than counted/);
  const gone = { ...sale, id: randomUUID(), items: [{ ...item, id: 'gone', name: 'Old item' }] };
  assert.equal((await send(gone)).sale.lines[0].name, 'Old item');

  assert.equal((await send({ ...sale, id: randomUUID(), staffId: 'someone-else' })).status, 409);
  assert.equal((await send({ ...sale, id: sale.id }, admin)).status, 404, 'another person cannot claim the same sale');
  assert.equal((await send({ ...sale, id: randomUUID(), expectedCents: 100 })).status, 400);
  assert.equal((await send({ ...sale, id: randomUUID(), cashCents: 100 })).status, 400);
  assert.equal((await send({ ...sale, id: randomUUID(), soldAt: new Date(Date.now() + 7200000).toISOString() })).status, 400);
  assert.equal((await send({ ...sale, id: randomUUID(), soldAt: new Date(Date.now() - 40 * 86400000).toISOString() })).status, 400);
});

test('each size and color can have its own scan code, and no two items share a code', async () => {
  await counted();
  const item = (id, changes, actor) => call(register, 'register', 'PATCH', { id, requestId: randomUUID(), changes }, actor);
  assert.equal((await item('robe', { variantCodes: { 'S|red': 'RB-S-RED' } }, clerk)).status, 403);
  assert.equal((await item('mask', { variantCodes: { 'One size|ink': 'MK-1' } })).status, 409, 'not counted by size yet');
  assert.equal((await item('robe', { variantCodes: { 'XL|red': 'RB-XL' } })).status, 409, 'unknown size');
  assert.equal((await item('robe', { variantCodes: { 'S|red': 'bad code!' } })).status, 400);
  assert.equal((await item('robe', { variantCodes: { 'S|red': 'SAMA:robe' } })).status, 400);

  const set = await item('robe', { serial: 'RB-100', variantCodes: { 'S|red': 'RB-S-RED', 'M|ink': '0012345' } });
  assert.equal(set.status, 200);
  assert.deepEqual(set.product.variants.map(row => [row.key, row.code]), [['S|red', 'RB-S-RED'], ['S|ink', ''], ['M|red', ''], ['M|ink', '0012345']]);
  assert.deepEqual((await saved('robe')).variantCodes, { 'S|red': 'RB-S-RED', 'M|ink': '0012345' });
  const seen = (await call(register, 'register', 'GET', undefined, clerk)).products.find(product => product.id === 'robe');
  assert.equal(seen.variants.find(row => row.key === 'M|ink').code, '0012345', 'cashiers get the codes to scan');

  // The same code cannot answer for two things, whatever its case or leading zeros.
  assert.equal((await item('mask', { barcode: 'rb-s-red' })).status, 409);
  assert.equal((await item('mask', { serial: '12345' })).status, 409);
  assert.equal((await item('robe', { variantCodes: { 'M|red': 'RB-100' } })).status, 409, 'same as the product serial');
  assert.equal((await item('robe', { variantCodes: { 'M|red': 'RB-M', 'S|ink': 'rb-m' } })).status, 409);
  assert.equal((await stock({ id: 'mask', barcode: 'RB-S-RED' })).status, 409, 'the stock screen checks size codes too');

  // Clearing a code frees it for another item, and the other codes stay.
  assert.equal((await item('robe', { variantCodes: { 'S|red': '' } })).status, 200);
  assert.deepEqual((await saved('robe')).variantCodes, { 'M|ink': '0012345' });
  assert.equal((await item('mask', { barcode: 'RB-S-RED' })).status, 200);
});
