import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { randomUUID, scryptSync } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { PDFDocument } from 'pdf-lib';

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
const { default: api } = await import('../netlify/functions/register.mjs');
const { default: receipts } = await import('../netlify/functions/register-receipt.mjs');
const { default: accounts } = await import('../netlify/functions/auth.mjs');
const { default: catalog } = await import('../netlify/functions/catalog.mjs');
const { default: owner } = await import('../netlify/functions/owner.mjs');
const { default: backupWorker } = await import('../netlify/functions/backup-background.mjs');
const { default: backupSchedule, config: backupConfig } = await import('../netlify/functions/backup-schedule.mjs');
const { setSetting, getSetting, putImage } = await import('../netlify/lib/db.mjs');
const { placeOrder, publicAvailability } = await import('../netlify/lib/commerce.mjs');
const { beirutDay, registerData, registerHistory, cashIn, saveDraft } = await import('../netlify/lib/register.mjs');
const { receiptToken } = await import('../netlify/lib/receipt-access.mjs');

const admin = { username: 'admin1', staffId: 'owner-id', role: 'admin', canDiscount: true };
const clerk = { username: 'employee1', staffId: 'clerk-id', role: 'employee', canDiscount: false };
const other = { username: 'employee2', staffId: 'other-id', role: 'employee', canDiscount: false };
const store = {
  products: [
    { id: 'pajamas', en: 'Satin pajamas', ar: 'بيجاما', price: 40, img: '/api/img/fabric1.webp' },
    { id: 'robe', en: 'Robe', ar: 'روب', price: 25, img: '/api/img/robe.webp' }
  ]
};
const headers = { 'content-type': 'application/json' };
const request = (path, method = 'GET', body, actor) => new Request('https://example.test/api/' + path, {
  method, ...(body ? { body: JSON.stringify(body) } : {}),
  headers: { ...headers, ...(actor ? { cookie: '__Secure-sama-session=' + actor.username + ':' + 'a'.repeat(64) } : {}) }
});
const endpoint = (query, method = 'GET', body, actor = admin) => api(request('register' + query, method, body, actor));
const sku = (id = 'pajamas', qty = 1, discount = 0, unitCents = 4000) => ({ id, qty, discount, unitCents });
async function draft(actor, items) {
  return (await (await endpoint('', 'PUT', { id: randomUUID(), version: 0, items }, actor)).json()).draft;
}
const pay = (draft, amount, cash = amount) => ({
  action: 'cash', id: draft.id, version: draft.version, expectedCents: amount, cashCents: cash
});
async function fixtures(quantity = 3) {
  await setSetting('commerce-v1', { revision: randomUUID(), inventory: { pajamas: { quantity, barcode: '100', costCents: 1300 },
    robe: { quantity: 5, barcode: '200' } }, orders: {} });
  await getStore({ name:'sama' }).setJSON('catalog', store);
  const { createHash } = await import('node:crypto');
  const hash = createHash('sha256').update('a'.repeat(64)).digest('hex');
  const users = Object.fromEntries([admin, clerk, other].map(actor => [actor.username, {
    ...actor, discount: actor.canDiscount, sessions: { [hash]: Date.now() + 360000 }
  }]));
  await setSetting('accounts-v1', { revision: randomUUID(), users });
}

test('draft changes do not reduce stock, and the last unit sells at most once across concurrent cashiers', async () => {
  await fixtures(1);
  const one = await draft(clerk, [sku(), sku('robe', 1, 0, 2500)]);
  const edit = await endpoint('', 'PUT', { ...one, items: [sku()] }, clerk);
  const edited = (await edit.json()).draft;
  const two = await draft(other, [sku()]);
  assert.deepEqual(await publicAvailability(), { pajamas: 1, robe: 5 });
  const outcomes = await Promise.all([
    endpoint('', 'POST', pay(edited, 4000, 5000), clerk), endpoint('', 'POST', pay(two, 4000), other)
  ]);
  assert.deepEqual(outcomes.map(response => response.status).sort(), [200, 409]);
  const index = outcomes.findIndex(response => response.ok);
  const recorded = await outcomes[index].json();
  const committed = index === 0 ? [edited, clerk, 5000] : [two, other, 4000];
  const retry = await endpoint('', 'POST', pay(committed[0], 4000, committed[2]), committed[1]);
  assert.equal((await retry.json()).sale.ref, recorded.sale.ref);
  assert.equal((await publicAvailability()).pajamas, 0);
  assert.equal((await publicAvailability()).robe, 5);
  assert.equal(recorded.sale.totalCents, 4000);
  assert.equal(recorded.sale.changeCents, committed[2] - 4000);
});
test('counter cashier cannot consume an online order reservation, and stock changes are additive and private', async () => {
  await fixtures(1);
  await placeOrder({ id:'online-fixture', status:'new', items:[{ id:'pajamas', qty:1 }] });
  const pending = await draft(clerk, [sku()]);
  assert.equal((await endpoint('', 'POST', pay(pending, 4000), clerk)).status, 409);
  const requestId = randomUUID();
  const increment = { id:'pajamas', requestId, add:3, changes:{ serial:'001501', qrCode:'https://label.invalid/x', costCents:1500 } };
  assert.equal((await endpoint('', 'PATCH', increment, clerk)).status, 403);
  assert.equal((await endpoint('', 'PATCH', increment)).status, 200);
  assert.equal((await (await endpoint('', 'PATCH', increment)).json()).product.quantity, 4);
  assert.equal((await publicAvailability()).pajamas, 3);
  assert.equal((await endpoint('', 'PATCH', { id:'robe', requestId:randomUUID(), changes:{ barcode:'001501' } })).status, 409);
  assert.equal((await endpoint('', 'POST', pay(pending, 4000), clerk)).status, 200);
  const privateData = await registerData(admin, store);
  const operatorData = await registerData(clerk, store);
  assert.equal(privateData.products[0].costCents, 1500);
  assert.equal(operatorData.products[0].costCents, undefined);
  assert.equal((await publicAvailability()).pajamas, 2);
});
test('price changes require review, discount access is explicit, and employee discounts notify the admin', async () => {
  await fixtures();
  assert.equal((await endpoint('', 'PUT', { id: randomUUID(), version: 0, items: [sku('pajamas', 1, 1250)] }, clerk)).status, 403);
  const grant = { action:'set-discount', username:clerk.username, enabled:true };
  assert.equal((await accounts(request('auth', 'PUT', grant, clerk))).status, 403);
  assert.equal((await accounts(request('auth', 'PUT', grant, admin))).status, 200);
  const pending = await draft(clerk, [sku('pajamas', 2, 1250)]);
  assert.equal((await endpoint('', 'PATCH', { id:'pajamas', requestId:randomUUID(), changes:{ storePriceCents:3600 } })).status, 200);
  assert.equal((await endpoint('', 'POST', pay(pending, 7000), clerk)).status, 409);
  const refresh = (await (await endpoint('', 'PUT', pending, clerk)).json()).draft;
  assert.equal(refresh.items[0].unitCents, 3600);
  const paidResponse = await endpoint('', 'POST', pay(refresh, 6300, 7000), clerk);
  assert.equal(paidResponse.status, 200);
  const { sale } = await paidResponse.json();
  assert.equal(sale.discountCents, 900);
  assert.equal(sale.changeCents, 700);
  assert.equal(sale.lines[0].costCents, undefined);
  assert.equal((await endpoint('?view=alerts', 'GET', undefined, clerk)).status, 403);
  const alerts = (await (await endpoint('?view=alerts')).json()).alerts;
  assert.equal(alerts[0].cashier, clerk.username);
  assert.equal(alerts[0].discountCents, 900);
});
test('Beirut midnight switches staff day and month totals while preserving yearly invoices', async () => {
  await fixtures(6);
  const Dec = new Date('2025-12-31T21:59:59Z');
  const Jan = new Date('2025-12-31T22:00:00Z');
  assert.equal(beirutDay(Dec), '2025-12-31');
  assert.equal(beirutDay(Jan), '2026-01-01');
  const first = (await saveDraft(clerk, store, { id:randomUUID(), version:0, items:[sku('pajamas', 2)] })).draft;
  const previous = await cashIn(clerk, store, pay(first, 8000), Dec);
  assert.equal(previous.summary.month.cents, 8000);
  const second = (await saveDraft(clerk, store, { id:randomUUID(), version:0, items:[sku('robe', 3, 0, 2500)] })).draft;
  const current = await cashIn(clerk, store, pay(second, 7500), Jan);
  assert.equal(current.summary.month.cents, 7500);
  const { report, invoices } = await registerHistory(admin, { period:'2026', month:'2026-01', page:1 });
  assert.equal(report.year.cents, 7500);
  assert.equal(report.best.name, 'Robe');
  assert.equal(report.best.qty, 3);
  assert.equal(invoices[0].cashier, clerk.username);
  assert.equal((await endpoint('?view=invoice&id=' + current.sale.id, 'GET', undefined, clerk)).status, 404);
  assert.equal((await endpoint('?view=invoice&id=' + current.sale.id)).status, 200);
});
test('signed receipts keep old links working and provide both thermal paper sizes', async () => {
  await fixtures();
  const open = await draft(clerk, [sku()]);
  const paid = await endpoint('', 'POST', pay(open, 4000), clerk);
  const { sale } = await paid.json();
  assert.equal(sale.attendant, clerk.username);
  const path = 'register-receipt/' + sale.id;
  const context = { params:{ id:sale.id } };
  assert.equal((await receipts(request(path), context)).status, 404);
  assert.equal((await endpoint('', 'POST', { action:'share', id:sale.id }, other)).status, 404);
  const share = await (await endpoint('', 'POST', { action:'share', id:sale.id }, clerk)).json();
  const url = new URL(share.link);
  assert.match(url.pathname, /^\/r\/[a-zA-Z0-9_-]{48}$/);
  assert.equal(url.search, '');
  const code = url.pathname.split('/').at(-1);
  const shared = { params: { code } };
  const tampered = code.slice(0, -1) + (code.endsWith('A') ? 'B' : 'A');
  assert.equal((await receipts(new Request(url), { params:{ code:tampered } })).status, 404);
  const token = await receiptToken(sale.id);
  assert.equal((await receipts(request(path + '?t=' + token + '1'), context)).status, 404);
  assert.equal((await receipts(request(path + '?t=' + token), context)).status, 200);
  const preview = await receipts(new Request(url), shared);
  const html = await preview.text();
  assert.match(html, /fabric1.webp/);
  assert.match(html, /Satin pajamas/);
  assert.match(html, /Served by <strong dir="auto">employee1/);
  assert.doesNotMatch(html, /POS-|1300/);
  assert.match(html, /\?format=print/);
  for (const width of [80, 58]) {
    url.searchParams.set('paper', width);
    url.searchParams.set('format', 'print');
    const print = await (await receipts(new Request(url), shared)).text();
    assert.match(print, new RegExp('data-paper="' + width + '"'));
    assert.match(print, /<dt>Change<\/dt>.*<dt>Total paid<\/dt>/);
    assert.doesNotMatch(print, /POS-|fabric1.webp/);
    url.searchParams.set('format', 'pdf');
    const document = await receipts(new Request(url), shared);
    assert.equal(document.headers.get('content-type'), 'application/pdf');
    assert.match(document.headers.get('content-disposition'), /filename="sama-receipt-[\d-]+\.pdf"/);
    const pdf = await PDFDocument.load(await document.arrayBuffer());
    assert.equal(pdf.getPageCount(), 1);
    assert.ok(Math.abs(pdf.getPage(0).getWidth() * 25.4 / 72 - width) < .001);
  }
  const text = await receipts(request(path + '?format=txt', 'GET', undefined, clerk), context);
  const content = await text.text();
  assert.match(content, /Item photo: https:\/\/example.test\/api\/img\/fabric1.webp/);
  assert.match(content, /Total paid: \$40\.00\s*$/);
  assert.doesNotMatch(content, /POS-/);
  assert.equal((await receipts(request(path + '?format=txt&t=' + token), context)).status, 404);
  url.searchParams.set('format', 'txt');
  assert.equal((await receipts(new Request(url), shared)).status, 404);
});

test('an admin receipt attributes the sale to Sama Lingerie', async () => {
  await fixtures();
  const open = await draft(admin, [sku()]);
  const { sale } = await (await endpoint('', 'POST', pay(open, 4000))).json();
  assert.equal(sale.attendant, 'Sama Lingerie');
  const print = await receipts(request('register-receipt/' + sale.id + '?format=print', 'GET', undefined, admin),
    { params:{ id:sale.id } });
  const content = await print.text();
  assert.match(content, /Served by <strong dir="auto">Sama Lingerie/);
  assert.doesNotMatch(content, /admin1|POS-/);
});

test('primary admin enrolls Superadmin once and only Superadmin can reset or revoke another admin', async () => {
  await fixtures();
  const secret = 'primary-fixture-credential';
  const salt = randomUUID();
  const state = await getSetting('accounts-v1');
  Object.assign(state.users.admin1, { salt, hash: scryptSync(secret, salt, 64, {
    N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024
  }).toString('hex') });
  await setSetting('accounts-v1', state);
  const activate = { action: 'activate-owner', currentPassword: secret, password: 'superadmin-fixture-credential' };
  assert.equal((await accounts(request('auth', 'PUT', activate, clerk))).status, 403);
  assert.equal((await accounts(request('auth', 'PUT', { ...activate, password: 'short' }, admin))).status, 400);
  assert.equal((await accounts(request('auth', 'PUT', activate, admin))).status, 201);
  assert.equal((await accounts(request('auth', 'PUT', activate, admin))).status, 409);
  const login = await accounts(request('auth', 'POST', { username: 'superadmin', password: activate.password }));
  assert.equal(login.status, 200);
  assert.equal((await login.json()).user.role, 'superadmin');
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const ownerRequest = (route, method = 'GET', body) => new Request('https://example.test/api/' + route, {
    method, headers: { ...headers, cookie }, ...(body ? { body: JSON.stringify(body) } : {})
  });
  const staffList = await (await accounts(request('auth?accounts=1', 'GET', undefined, admin))).text();
  assert.doesNotMatch(staffList, /superadmin|salt|hash/);
  const reset = { action: 'set-password', username: 'superadmin', password: 'replacement-fixture-password' };
  assert.equal((await accounts(request('auth', 'PUT', reset, admin))).status, 403);
  assert.equal((await accounts(ownerRequest('auth', 'PUT', { ...reset, username: 'admin1' }))).status, 200);
  assert.equal((await accounts(request('auth?accounts=1', 'GET', undefined, admin))).status, 401);
  assert.equal((await accounts(ownerRequest('auth', 'DELETE', { username: 'admin1' }))).status, 200);
  assert.equal((await accounts(ownerRequest('auth', 'DELETE', { username: 'superadmin' }))).status, 404);
  assert.equal((await api(ownerRequest('register?view=alerts'))).status, 200);
});

test('backups copy store data and photos, and catalogue recovery leaves stock intact', async () => {
  await fixtures();
  const state = await getSetting('accounts-v1');
  state.users.superadmin = { ...admin, role: 'superadmin', username: 'superadmin',
    salt: 'private-verifier-salt', hash: 'private-verifier-hash', sessions: state.users.admin1.sessions };
  await setSetting('accounts-v1', state);
  const operator = state.users.superadmin;
  const call = (path, method = 'GET', body, actor = operator) => request(path, method, body, actor);
  const live = {
    cats: [{ id:'sleep', en:'Sleep', ar:'نوم' }], colors: {}, deals: [],
    products: [{ id:'pajamas', cat:'sleep', en:'Satin pajamas', ar:'بيجاما', price:40,
      img:'/api/img/fabric1.webp', imgs:[], colors:[], sizes:[] }],
    about: { acceptOrders: true, contact: { whatsapp:'96176123456', instagram:'sama_test' } }
  };
  await getStore({ name:'sama' }).setJSON('catalog', live);
  await putImage('fabric1.webp', new Blob(['fixture image bytes']), 'image/webp');
  assert.equal((await owner(call('owner', 'GET', undefined, admin), {})).status, 403);
  const context = { site:{ url:'https://example.test' }, deploy:{ context:'production', published:true } };
  const dispatch = mock.method(globalThis, 'fetch', async (url, options) => {
    await backupWorker(new Request(url, options));
    return new Response(null, { status: 202 });
  });
  let backup;
  try {
    assert.equal(backupConfig.schedule, '0 1 * * *');
    await backupSchedule(null, { ...context, deploy:{ context:'deploy-preview', published:true } });
    assert.equal(dispatch.mock.callCount(), 0);
    await backupSchedule(null, context);
    assert.equal(dispatch.mock.callCount(), 1);
    const queued = await owner(call('owner', 'POST', { action:'backup' }), context);
    assert.equal(queued.status, 202);
    backup = (await queued.json()).id;
  } finally { dispatch.mock.restore(); }
  const status = await (await owner(call('owner'), context)).json();
  assert.equal(status.history.find(job => job.id === backup).status, 'ready');
  assert.equal(status.history.find(job => job.id === backup).imageCount, 1);
  const data = await owner(call('owner?backup=' + backup + '&download=1'), context);
  const dataText = gunzipSync(Buffer.from(await data.arrayBuffer())).toString();
  assert.doesNotMatch(dataText, /private-verifier-|sessions|receipt-signing/);
  assert.match(dataText, /sama_test|commerce-v1|fabric1.webp/);
  const photo = await owner(call('owner?backup=' + backup + '&photo=fabric1.webp'), context);
  assert.equal(await photo.text(), 'fixture image bytes');
  const verification = await owner(call('owner?backup=' + backup + '&photo=fabric1.webp&verify=1'), context);
  assert.deepEqual(await verification.json(), {verified:true});
  const photoHash = JSON.parse(dataText).photos[0].sha256;
  const archive = getStore({name:'sama-private-backups'});
  const photoKey = 'photos/' + photoHash;
  await archive.set(photoKey, new Blob(['corrupted fixture']));
  assert.equal((await owner(call('owner?backup=' + backup + '&photo=fabric1.webp&verify=1'), context)).status,409);
  await archive.set(photoKey,new Blob(['fixture image bytes']));
  const preview = await (await owner(call('owner?backup=' + backup), context)).json();
  assert.deepEqual(preview.preview,{added:0,removed:0,changed:0});
  assert.equal(preview.products,1);
  assert.equal(preview.counts.staff,4);

  const previous = await (await catalog(call('catalog'))).json();
  const remove = () => {
    const write = call('catalog', 'PUT', { ...live, products: [] }, admin);
    write.headers.set('x-catalog-version', previous.version);
    return catalog(write);
  };
  assert.equal((await remove()).status, 200);
  assert.equal((await catalog(call('catalog', 'PUT', { ...live, about: { contact: { whatsapp:'abc', instagram:'test' } } }))).status, 400);
  const recovery = await (await owner(call('owner'), context)).json();
  assert.deepEqual(recovery.trash.map(row => row.id), ['pajamas']);
  assert.equal((await owner(call('owner', 'POST', { action:'restore-product', id:'pajamas' }), context)).status, 200);
  assert.equal((await getSetting('commerce-v1')).inventory.pajamas.quantity, 3);
  assert.equal((await remove()).status, 409);
  const backupDetail = await (await owner(call('owner?backup=' + backup), context)).json();
  assert.equal((await owner(call('owner', 'POST', {
    action:'restore-catalogue', id:backup, confirm:'RESTORE', version:backupDetail.version
  }), context)).status, 200);
  assert.equal((await (await catalog(call('catalog'))).json()).about.acceptOrders, false);
  await setSetting('catalog-trash-v1', { rows: [{ id:'old-item', product:{ en:'Expired' },
    deletedAt:new Date(Date.now() - 49 * 3600000).toISOString() }] });
  assert.equal((await owner(call('owner', 'POST', { action:'restore-product', id:'old-item' }), context)).status, 404);
});

test('business records are admin-only and supplier receipts update stock and audit once', async () => {
  await fixtures(3);
  const expense = {action:'expense',requestId:randomUUID(),description:'Utilities',amountCents:500};
  assert.equal((await endpoint('', 'POST', expense, clerk)).status,403);
  assert.equal((await endpoint('', 'POST', expense)).status,200);
  assert.equal((await endpoint('', 'POST', expense)).status,200);
  const purchase = {action:'purchase',requestId:randomUUID(),productId:'pajamas',quantity:2,unitCostCents:1300,supplier:'Fixture supplier',reference:'INV-1'};
  assert.equal((await endpoint('', 'POST', purchase, clerk)).status,403);
  assert.equal((await endpoint('', 'POST', purchase)).status,200);
  assert.equal((await endpoint('', 'POST', purchase)).status,200);
  assert.equal((await publicAvailability()).pajamas,5);
  const sale = await draft(clerk,[sku()]);
  assert.equal((await endpoint('', 'POST', pay(sale,4000),clerk)).status,200);
  assert.equal((await endpoint('?view=business','GET',undefined,clerk)).status,403);
  const report = await (await endpoint('?view=business&period='+beirutDay())).json();
  assert.equal(report.expenseCents,500); assert.equal(report.purchaseCents,2600);
  assert.equal(report.estimatedProfitCents,2200);
  assert.deepEqual(report.movements.map(x=>[x.type,x.before,x.after]),[['POS sale',5,4],['supplier purchase',3,5]]);
});

test('Superadmin MFA enrollment, recovery, old session revocation and one-time code replay', async () => {
  await fixtures();
  const secret='mfa-fixture-password-123', salt=randomUUID();
  const saved=await getSetting('accounts-v1');
  saved.users.superadmin={username:'superadmin',role:'superadmin',staffId:'mfa-test',salt,hash:scryptSync(secret,salt,64,{N:32768,r:8,p:3,maxmem:64*1024*1024}).toString('hex'),sessions:saved.users.admin1.sessions};
  await setSetting('accounts-v1',saved);
  // The shared fixture test storage holds earlier rate-limit buckets; use a fresh fixture for this flow.
  for(const {key} of (await getStore({name:'auth'}).list({prefix:'login-'})).blobs) await getStore({name:'auth'}).delete(key);
  const ownerActor=saved.users.superadmin;
  const context={ip:'fixture-mfa'};
  assert.equal((await accounts(request('auth','PUT',{action:'mfa-begin',password:secret},clerk),context)).status,403);
  const begin=await accounts(request('auth','PUT',{action:'mfa-begin',password:secret},ownerActor),context);
  assert.equal(begin.status,200); assert.match((await begin.json()).secret,/^[A-Z2-7]{32}$/);
  const pending=(await getSetting('accounts-v1')).users.superadmin.mfaPending;
  const {totp}=await import('../netlify/lib/totp.mjs');
  const code=totp(pending.secret,Math.floor(Date.now()/30000));
  const enable=await accounts(request('auth','PUT',{action:'mfa-enable',password:secret,code},ownerActor),context);
  assert.equal(enable.status,200); const enabled=await enable.json(); assert.equal(enabled.user.mfaEnabled,true); assert.equal(enabled.recoveryCodes.length,8);
  assert.equal((await accounts(request('auth','GET',undefined,ownerActor),context)).status,200);
  assert.equal((await (await accounts(request('auth','GET',undefined,ownerActor),context)).json()).user,null);
  const login=body=>accounts(request('auth','POST',{username:'superadmin',password:secret,...body}),context);
  assert.equal((await login({})).status,401);
  assert.equal((await login({code})).status,401);
  assert.equal((await login({code:enabled.recoveryCodes[0]})).status,200);
  assert.equal((await login({code:enabled.recoveryCodes[0]})).status,401);
});
