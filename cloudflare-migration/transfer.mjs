import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { setEnvironmentContext, getStore } from '@netlify/blobs';
import { createClient } from '@supabase/supabase-js';
import { readBackupData, backupImage, backupImageKeys } from '../netlify/lib/db.mjs';
import { supabaseArchive } from '../netlify/lib/supabase-archive.mjs';

const sourceSite = '81bd9a96-5709-4641-b67c-e016a3be4a57';
const [action, path] = process.argv.slice(2);
if (!['export', 'import'].includes(action) || !path) throw new Error('Usage: transfer.mjs export|import <private snapshot directory>');
const folder = resolve(path);
const readJSON = async file => JSON.parse(await readFile(file, 'utf8'));
const must = ({ data, error }) => {
  if (error) throw new Error(error.message);
  return data;
};
const write = async (relative, contents) => {
  const target = join(folder, relative);
  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  await writeFile(target, contents, { mode: 0o600 });
};
const digest = input => createHash('sha256').update(input).digest('hex');
const validMedia = name => /^[a-z0-9][a-z0-9_.-]{0,115}\.(?:png|jpe?g|webp|avif)$/i.test(name);
const validBackup = name => /^(?:scheduled-\d{4}-\d\d-\d\dT\d\d|(?:manual|catalogue)-[a-f0-9-]{36})$/.test(name);
async function batch(items, operation) {
  for (let index = 0; index < items.length; index += 6) {
    await Promise.all(items.slice(index, index + 6).map(operation));
  }
}

async function netlifyExport() {
  const configFile = process.platform === 'win32' && process.env.APPDATA
    ? join(process.env.APPDATA, 'netlify/Config/config.json')
    : join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'netlify/config.json');
  const cfg = await readJSON(configFile);
  const token = cfg.users?.[cfg.userId]?.auth?.token || process.env.NETLIFY_AUTH_TOKEN;
  if (!token) throw new Error('Netlify authorization required');
  setEnvironmentContext({ siteID: sourceSite, token });
  const data = await readBackupData();
  if (data.backend !== 'blobs' || !data.catalog?.products?.length || !data.settings['accounts-v1']) {
    throw new Error('Could not verify the source store');
  }
  const assets = [];
  await batch((await backupImageKeys()).filter(validMedia), async key => {
    const { data: bytes, type } = await backupImage(key);
    await write('images/' + key, Buffer.from(bytes));
    assets.push({ key, type });
  });

  const archive = getStore({ name: 'sama-private-backups', consistency: 'strong' });
  const { blobs } = await archive.list({ prefix: 'jobs/' });
  const jobs = [], keys = new Set();
  await batch(blobs, async ({ key }) => {
    const job = await archive.get(key, { type: 'json' });
    if (job?.status !== 'ready' || !validBackup(job.id)) return;
    const bytes = await archive.get('data/' + job.id, { type: 'arrayBuffer' });
    if (!bytes) return;
    const { gunzipSync } = await import('node:zlib');
    for (const photo of JSON.parse(gunzipSync(bytes).toString()).photos || []) {
      if (/^[0-9a-f]{64}$/.test(photo.hash)) keys.add(photo.hash);
    }
    await write('backup-data/' + job.id, Buffer.from(bytes));
    jobs.push(job);
  });
  await batch([...keys], async hash => {
    const bytes = await archive.get('photos/' + hash, { type: 'arrayBuffer' });
    if (!bytes || digest(Buffer.from(bytes)) !== hash) throw new Error('An archived image could not be verified');
    await write('backup-photos/' + hash, Buffer.from(bytes));
  });
  await write('snapshot.json', JSON.stringify({ sourceSite, capturedAt: new Date().toISOString(),
    ...data, assets, jobs, backupPhotos: [...keys] }));
  console.log(JSON.stringify({ products: data.catalog.products.length, images: assets.length, legacyOrders: data.legacyOrders.length,
    managedOrders: Object.keys(data.settings['commerce-v1']?.orders || {}).length,
    sales: Object.keys(data.settings['commerce-v1']?.posSales || {}).length, backups: jobs.length }));
}

async function supabaseImport() {
  const file = await readFile(join(folder, 'snapshot.json'));
  const copy = JSON.parse(file.toString());
  if (copy.sourceSite !== sourceSite || copy.backend !== 'blobs') throw new Error('Unexpected migration snapshot');
  const { SUPABASE_URL, SUPABASE_SERVICE_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY || !/^https:\/\/[a-z]+\.supabase\.co$/.test(SUPABASE_URL)) throw new Error('Destination credentials required');
  const client = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const marker = 'sama-migration-source-v1';
  const checksum = digest(file);
  const existing = must(await client.from('settings').select('value').eq('key', marker).maybeSingle());
  if (existing && existing.value.checksum !== checksum) throw new Error('Destination is already associated with another import');
  if (!existing) {
    const catalog = must(await client.rpc('get_catalog'));
    const accounts = must(await client.from('settings').select('key').eq('key', 'accounts-v1').maybeSingle());
    const legacy = must(await client.from('orders').select('id').limit(1));
    if (catalog?.products?.length || catalog?.cats?.length || accounts || legacy.length) throw new Error('Choose a fresh database for the migration');
    must(await client.from('settings').insert({ key: marker, value: { checksum } }));
  }
  await batch(copy.assets.filter(asset => validMedia(asset.key)), async ({ key, type }) => {
    const value = await readFile(join(folder, 'images', key));
    must(await client.storage.from('images').upload(key, value, { upsert: true, contentType: type }));
  });

  if (copy.legacyOrders.length) {
    must(await client.from('sama_legacy_imports').upsert(copy.legacyOrders.map(order => ({
      id: String(order.id), captcha_seed: order.captcha_seed || null, created_at: order.created_at,
      status: order.status, value: order
    }))));
  }
  const settings = Object.entries(copy.settings).filter(([key]) => !['about', 'catalog-meta', marker].includes(key));
  await batch(settings, async ([key, value]) => { must(await client.from('settings').upsert({ key, value })); });
  must(await client.rpc('replace_catalog', { c: copy.catalog }));

  const archive = supabaseArchive(client);
  await batch(copy.backupPhotos.filter(hash => /^[0-9a-f]{64}$/.test(hash)), async hash => {
    await archive.set('photos/' + hash, await readFile(join(folder, 'backup-photos', hash)), { onlyIfNew: true });
  });
  await batch(copy.jobs.filter(job => validBackup(job.id)), async job => {
    await archive.set('data/' + job.id, await readFile(join(folder, 'backup-data', job.id)));
    await archive.setJSON('jobs/' + job.id, job);
  });
  const verified = must(await client.rpc('get_catalog'));
  if (JSON.stringify(verified.products.map(p => p.id)) !== JSON.stringify(copy.catalog.products.map(p => p.id))) {
    throw new Error('Destination product verification failed');
  }
  console.log(JSON.stringify({ imported: true, products: verified.products.length, photos: copy.assets.length, archives: copy.jobs.length }));
}
await mkdir(folder, { mode: 0o700, recursive: true });
await (action === 'export' ? netlifyExport() : supabaseImport());
