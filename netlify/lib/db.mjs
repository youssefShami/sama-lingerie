// Data layer with two backends:
//   • Supabase (Postgres + Storage) when SUPABASE_URL and SUPABASE_SERVICE_KEY are set  ← production
//   • Netlify Blobs otherwise                                                              ← local dev / fallback
// Every function below returns plain data so the API routes never care which one is active.
import { getStore } from '@netlify/blobs';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';

const env = (k) => { try { return (globalThis.Netlify && Netlify.env.get(k)) || process.env[k] || ''; } catch { return process.env[k] || ''; } };
export const SUPABASE_URL = env('SUPABASE_URL').replace(/\/$/, '');
// Supabase Edge Functions reserve the SUPABASE_ prefix and provide the service role key themselves.
const SERVICE_KEY = env('SUPABASE_SERVICE_KEY') || env('SUPABASE_SERVICE_ROLE_KEY');
export const backend = SUPABASE_URL && SERVICE_KEY ? 'supabase' : 'blobs';

let _sb = null;
export function sb() {
  if (!_sb) _sb = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  return _sb;
}
const store = (name) => getStore({ name, consistency: 'strong' });
const must = ({ data, error }) => { if (error) throw new Error(error.message || String(error)); return data; };

/* ---------------- catalogue ---------------- */
export async function getCatalog() {
  if (backend === 'supabase') {
    const data = must(await sb().rpc('get_catalog'));
    if (!data || !Array.isArray(data.products) || !data.products.length && !data.cats.length) return null;
    return data;
  }
  return store('sama').get('catalog', { type: 'json' });
}
export async function setCatalog(catalog) {
  if (backend === 'supabase') { must(await sb().rpc('replace_catalog', { c: catalog })); return; }
  const s = store('sama');
  const prev = await s.get('catalog'); if (prev) await s.set('catalog-prev', prev);
  await s.setJSON('catalog', catalog);
}

/* ---------------- images ---------------- */
export async function putImage(key, buf, type) {
  if (backend === 'supabase') {
    must(await sb().storage.from('images').upload(key, buf, { contentType: type, upsert: true, cacheControl: '31536000' }));
    // The shop's own address lets Cloudflare cache photos instead of using the Supabase transfer allowance.
    return `/api/img/${key}`;
  }
  await store('images').set(key, buf, { metadata: { type, size: buf.byteLength, at: Date.now() } });
  return `/api/img/${key}`;
}
export async function deleteImage(key) {
  if (backend === 'supabase') { must(await sb().storage.from('images').remove([key])); return; }
  await store('images').delete(key);
}
export async function listImages() {
  if (backend === 'supabase') { const d = must(await sb().storage.from('images').list('', { limit: 1000 })); return d.map((f) => f.name); }
  const { blobs } = await store('images').list(); return blobs.map((b) => b.key);
}
export async function getImageStream(key) {
  if (backend === 'supabase') {
    const response = await fetch(SUPABASE_URL + '/storage/v1/object/public/images/' + encodeURIComponent(key));
    if (!response.ok) return null;
    return { data: response.body, metadata: { type: response.headers.get('content-type') } };
  }
  return store('images').getWithMetadata(key, { type: 'stream' });
}

/* ---------------- settings (password hash etc.) ---------------- */
export async function getSetting(key) {
  if (backend === 'supabase') { const d = must(await sb().from('settings').select('value').eq('key', key).maybeSingle()); return d ? d.value : null; }
  const v = await store('auth').get(key); return v == null ? null : JSON.parse(v);
}
export async function setSetting(key, value) {
  if (backend === 'supabase') { must(await sb().from('settings').upsert({ key, value, updated_at: new Date().toISOString() })); return; }
  await store('auth').set(key, JSON.stringify(value));
}

// Optimistic transactions prevent concurrent functions from overwriting the same stock or login state.
export async function transact(key, operation) {
  const blobs = backend === 'blobs' ? store('auth') : null;
  for (let attempt = 0; attempt < 12; attempt++) {
    const previous = blobs
      ? await blobs.getWithMetadata(key, { type: 'json' })
      : must(await sb().from('settings').select('value').eq('key', key).maybeSingle());
    const current = previous ? (blobs ? previous.data : previous.value) : null;
    const { value, result } = operation(current);
    if (value === undefined) return result;
    const next = { ...value, revision: randomUUID() };
    if (blobs) {
      const options = previous ? { onlyIfMatch: previous.etag } : { onlyIfNew: true };
      if ((await blobs.setJSON(key, next, options)).modified) return result;
    } else if (previous) {
      const response = await sb().from('settings').update({ value: next, updated_at: new Date().toISOString() })
        .eq('key', key).eq('value->>revision', current.revision).select('key');
      if (must(response).length) return result;
    } else {
      const { error } = await sb().from('settings').insert({ key, value: next });
      if (!error) return result;
      if (error.code !== '23505') throw new Error(error.message);
    }
    await new Promise((resolve) => setTimeout(resolve, 5 + Math.random() * 20));
  }
  throw new Error('concurrent update, please try again');
}

/* ---------------- orders ---------------- */
const orderKey = (id) => `order-${String(id).padStart(16, '0')}`;
export async function orderForCheckout(seed) {
  if (backend === 'supabase') {
    const imported = must(await sb().from('sama_legacy_imports').select('value').eq('captcha_seed', seed).maybeSingle());
    return imported?.value || must(await sb().from('orders').select('*').eq('captcha_seed', seed).maybeSingle());
  }
  return store('orders').get(orderKey(seed), { type: 'json' });
}
export async function getLegacyOrder(id) {
  if (backend === 'supabase') {
    const imported = must(await sb().from('sama_legacy_imports').select('value').eq('id', String(id)).maybeSingle());
    if (imported) return imported.value;
    if (!/^\d{1,18}$/.test(String(id))) return null;
    return must(await sb().from('orders').select('*').eq('id', id).maybeSingle());
  }
  return store('orders').get(orderKey(id), { type: 'json' });
}
export async function createOrder(o) {
  if (backend === 'supabase') return must(await sb().from('orders').insert(o).select().single());
  const s = store('orders');
  // Old orders marked only the seed, while new orders use it as the row key.
  if (await s.get(`seed-${o.captcha_seed}`)) throw new Error('duplicate key captcha_seed');
  const now = new Date().toISOString();
  const row = { id: o.captcha_seed, created_at: now, updated_at: now, ...o };
  const { modified } = await s.setJSON(orderKey(row.id), row, { onlyIfNew: true });
  if (!modified) throw new Error('duplicate key captcha_seed');
  return row;
}
export async function listOrders({ status, limit = 200 } = {}) {
  if (backend === 'supabase') {
    let q = sb().from('orders').select('*').order('created_at', { ascending: false }).limit(limit);
    let imported = sb().from('sama_legacy_imports').select('value').order('created_at', { ascending: false }).limit(limit);
    if (status) {
      q = q.eq('status', status);
      imported = imported.eq('status', status);
    }
    const [original, migrated] = (await Promise.all([q, imported])).map(must);
    return [...original, ...migrated.map(row => row.value)]
      .sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, limit);
  }
  const s = store('orders');
  const { blobs } = await s.list({ prefix: 'order-' });
  const rows = await Promise.all(blobs.map((b) => s.get(b.key, { type: 'json' })));
  return rows.filter(Boolean).filter((r) => !status || r.status === status).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, limit);
}
export async function updateOrder(id, patch) {
  patch.updated_at = new Date().toISOString();
  if (backend === 'supabase') return must(await sb().from('orders').update(patch).eq('id', id).select().single());
  const s = store('orders'); const key = orderKey(id);
  const row = await s.get(key, { type: 'json' }); if (!row) return null;
  Object.assign(row, patch); await s.setJSON(key, row); return row;
}

const persistentSetting = (key) => !key.startsWith('login-') && key !== 'catalog-writer-v1';
async function readTable(table, key) {
  const result = [];
  for (let offset = 0; ; offset += 500) {
    const page = must(await sb().from(table).select('*').order(key).range(offset, offset + 499));
    result.push(...page);
    if (page.length < 500) return result;
  }
}

export async function readBackupData() {
  const catalog = await getCatalog();
  let settings, orders;
  if (backend === 'supabase') {
    const [savedSettings, savedOrders, imported] = await Promise.all([
      readTable('settings', 'key'), readTable('orders', 'id'), readTable('sama_legacy_imports', 'id')
    ]);
    settings = Object.fromEntries(savedSettings.filter(row => persistentSetting(row.key)).map(row => [row.key, row.value]));
    orders = [...savedOrders, ...imported.map(row => row.value)];
  } else {
    const auth = store('auth'), legacy = store('orders');
    const [savedSettings, savedOrders] = await Promise.all([auth.list(), legacy.list({ prefix: 'order-' })]);
    settings = {};
    orders = [];
    for (const { key } of savedSettings.blobs.filter(row => persistentSetting(row.key))) {
      const value = await auth.get(key, { type: 'json' });
      if (value !== null) settings[key] = value;
    }
    for (const { key } of savedOrders.blobs) {
      const value = await legacy.get(key, { type: 'json' });
      if (value !== null) orders.push(value);
    }
  }
  // Password verifiers are useful for disaster recovery. Session tokens are deliberately disposable.
  for (const user of Object.values(settings['accounts-v1']?.users || {})) { user.sessions = {}; delete user.mfaPending; }
  return { catalog, settings, legacyOrders: orders, backend };
}

export async function backupImageKeys() {
  if (backend === 'blobs') return listImages();
  const keys = [];
  for (let offset = 0; ; offset += 100) {
    const page = must(await sb().storage.from('images').list('', { limit: 100, offset, sortBy: { column: 'name', order: 'asc' } }));
    keys.push(...page.filter(file => file.id).map(file => file.name));
    if (page.length < 100) return keys;
  }
}

export async function backupImage(key) {
  if (backend === 'supabase') {
    const photo = must(await sb().storage.from('images').download(key));
    return { data: await photo.arrayBuffer(), type: photo.type };
  }
  const photo = await store('images').getWithMetadata(key, { type: 'arrayBuffer' });
  if (!photo) throw new Error('Image changed during backup');
  return { data: photo.data, type: photo.metadata?.type };
}
