import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { gzip, gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { getStore } from '@netlify/blobs';
import { readBackupData, backupImage, backupImageKeys, putImage, getCatalog, backend, sb } from './db.mjs';
import { catalogVersion, publishCatalog } from './catalog-recovery.mjs';
import { initializeNewProducts } from './commerce.mjs';

import { supabaseArchive } from './supabase-archive.mjs';

const archive = () => backend === 'supabase' ? supabaseArchive(sb()) :
  getStore({ name: 'sama-private-backups', consistency: 'strong' });
const pack = promisify(gzip), unpack = promisify(gunzip);
const sha = (input) => createHash('sha256').update(input).digest('hex');
const RETENTION = 30 * 24 * 60 * 60 * 1000;
const EXPIRE_JOB = 25 * 60 * 1000;
export const backupId = (id) => typeof id === 'string' && /^(?:scheduled-\d{4}-\d\d-\d\dT\d\d|(?:manual|catalogue)-[a-f0-9-]{36})$/.test(id);
const imageName = (name) => typeof name === 'string' && /^[a-z0-9][a-z0-9_.-]{0,115}\.(?:png|jpe?g|webp|avif)$/i.test(name);
const jobKey = (id) => 'jobs/' + id;
const dataKey = (id) => 'data/' + id;
const photoKey = (hash) => 'photos/' + hash;
const contentType = (key, suggested) => {
  if (['image/webp', 'image/jpeg', 'image/png', 'image/avif'].includes(suggested)) return suggested;
  const ext = key.split('.').at(-1).toLowerCase();
  return 'image/' + (ext === 'jpg' ? 'jpeg' : ext);
};
const jobs = async (store) => {
  const { blobs } = await store.list({ prefix: 'jobs/' });
  return (await Promise.all(blobs.map(({ key }) => store.get(key, { type: 'json' })))).filter(Boolean);
};

export async function backupHistory() {
  const history = await jobs(archive());
  return history.filter(job => Date.now() - Date.parse(job.startedAt) < RETENTION)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .map(({ id, startedAt, finishedAt, status, imageCount, by, error }) => ({
      id, startedAt, finishedAt, status: ['queued', 'running'].includes(status) &&
        Date.now() - Date.parse(startedAt) > EXPIRE_JOB ? 'interrupted' : status,
      imageCount, by, error
    }));
}

export async function queueBackup(context, by) {
  const origin = new URL(context.site.url);
  if (origin.protocol !== 'https:' && origin.hostname !== 'localhost') throw new Error('Site URL unavailable');
  const store = archive();
  const now = new Date();
  const id = by === 'Scheduled' ? 'scheduled-' + now.toISOString().slice(0, 13) : 'manual-' + randomUUID();
  const token = randomBytes(32).toString('hex');
  const job = { id, startedAt: now.toISOString(), status: 'queued', by, tokenHash: sha(token) };
  if (!(await store.setJSON(jobKey(id), job, { onlyIfNew: true })).modified) return id;
  if (typeof context.waitUntil === 'function') {
    context.waitUntil(runBackup(id, token));
    return id;
  }
  try {
    const response = await fetch(new URL('/.netlify/functions/backup-background', origin), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, token }),
      signal: AbortSignal.timeout(15_000)
    });
    if (response.status !== 202) throw new Error('Backup worker unavailable');
  } catch (error) {
    const saved = await store.getWithMetadata(jobKey(id), { type: 'json' });
    if (saved?.data.status === 'queued') {
      await store.setJSON(jobKey(id), { ...job, tokenHash: undefined, status: 'failed', error: 'Could not start the backup worker.' },
        { onlyIfMatch: saved.etag });
    }
    throw error;
  }
  return id;
}

export async function runBackup(id, token) {
  if (!backupId(id) || typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) return;
  const store = archive();
  const claim = await store.getWithMetadata(jobKey(id), { type: 'json' });
  if (!claim || claim.data.status !== 'queued' || Date.now() - Date.parse(claim.data.startedAt) > EXPIRE_JOB ||
      !timingSafeEqual(Buffer.from(sha(token), 'hex'), Buffer.from(claim.data.tokenHash, 'hex'))) return;
  const { tokenHash, ...job } = claim.data;
  if (!(await store.setJSON(jobKey(id), { ...job, status: 'running' }, { onlyIfMatch: claim.etag })).modified) return;
  let step = 'Read store data';
  try {
    const data = await readBackupData();
    step = 'Copy uploaded photos';
    const photos = [], keys = (await backupImageKeys()).filter(imageName);
    for (let offset = 0; offset < keys.length; offset += 6) {
      const batch = await Promise.all(keys.slice(offset, offset + 6).map(async key => {
        const { data: bytes, type } = await backupImage(key);
        const hash = sha(Buffer.from(bytes));
        if (!await store.getMetadata(photoKey(hash))) {
          await store.set(photoKey(hash), bytes, { onlyIfNew: true });
        }
        return { key, hash, type: contentType(key, type) };
      }));
      photos.push(...batch);
    }
    step = 'Save snapshot';
    const packed = await pack(JSON.stringify({ format: 1, capturedAt: job.startedAt, ...data, photos }));
    await store.set(dataKey(id), new Blob([packed]));
    await store.setJSON(jobKey(id), {
      ...job, status: 'ready', finishedAt: new Date().toISOString(), imageCount: photos.length, checksum: sha(packed)
    });
  } catch (error) {
    console.error('Sama backup failed', step, error?.name);
    await store.setJSON(jobKey(id), {
      ...job, status: 'failed', finishedAt: new Date().toISOString(), error: step + ' failed. Start a new backup to retry.'
    });
    return;
  }
  // A failure to prune old job data must not mark a completed snapshot as failed.
  try {
    for (const old of await jobs(store)) {
      if (Date.now() - Date.parse(old.startedAt) < RETENTION) continue;
      await store.delete(dataKey(old.id));
      await store.delete(jobKey(old.id));
    }
  } catch (error) { console.error('Sama backup retention cleanup failed', error?.name); }
}

export async function readBackup(id) {
  if (!backupId(id)) return null;
  const store = archive();
  const job = await store.get(jobKey(id), { type: 'json' });
  if (job?.status !== 'ready' || Date.now() - Date.parse(job.startedAt) >= RETENTION) return null;
  const data = await store.get(dataKey(id), { type: 'arrayBuffer' });
  if (!data) return null;
  if (job.checksum && sha(Buffer.from(data)) !== job.checksum) throw new Error('Backup checksum mismatch');
  return JSON.parse((await unpack(Buffer.from(data))).toString());
}
export function exportBackup(snapshot) {
  const { settings: saved, ...data } = snapshot;
  const { 'accounts-v1': staff } = saved;
  const settings = Object.fromEntries(Object.entries(saved).filter(([key]) =>
    ['commerce-v1', 'catalog-trash-v1', 'about', 'catalog-meta'].includes(key)
  ));
  return { ...data, photos: data.photos.map(({ key, type, hash }) => ({ key, type, sha256: hash })), settings, staff: Object.values(staff?.users || {})
    .map(({ username, role, staffId, discount }) => ({ username, role, staffId, discount: discount === true })) };
}
export async function downloadPhoto(snapshot, key) {
  if (!imageName(key)) return null;
  const photo = snapshot.photos.find(row => row.key === key);
  if (!photo) return null;
  const data = await archive().get(photoKey(photo.hash), { type: 'arrayBuffer' });
  return data && sha(Buffer.from(data)) === photo.hash ? { data, type: photo.type } : null;
}
export async function restoreBackupCatalog(snapshot, actor, version) {
  const catalogue = snapshot.catalog;
  if (!catalogue) throw Object.assign(new Error('This backup has no published catalogue.'), { status: 404 });
  const current = await getCatalog();
  if (catalogVersion(current) !== version) throw Object.assign(new Error('The catalogue changed. Reload and choose the backup again.'), { status: 409 });
  // Keep a copy of the current catalogue as a separate recovery point before replacing it.
  const backup = archive();
  const priorId = 'catalogue-' + randomUUID();
  const now = new Date().toISOString();
  const packed = await pack(JSON.stringify({ format: 1, capturedAt: now, catalog: current, settings: {}, legacyOrders: [], photos: [] }));
  await backup.set(dataKey(priorId), new Blob([packed]));
  await backup.setJSON(jobKey(priorId), { id: priorId, startedAt: now, finishedAt: now,
    status: 'ready', by: 'Before restore · ' + actor.username, imageCount: 0, checksum: sha(packed) });
  const live = new Set(await backupImageKeys());
  const referenced = new Set([
    catalogue.about?.img, catalogue.about?.img2, ...catalogue.products.flatMap(product => [product.img, product.thumb, ...product.imgs])
  ].filter(Boolean).map(url => url.split('/').pop()));
  for (const { key, type } of snapshot.photos.filter(photo => referenced.has(photo.key) && !live.has(photo.key))) {
    const saved = await downloadPhoto(snapshot, key);
    if (!saved) throw new Error('Backup photo is unavailable');
    await putImage(key, saved.data, type);
  }
  // A recovered catalogue is never an implicit authorization to reopen checkout.
  return publishCatalog({ ...catalogue, about: { ...catalogue.about, acceptOrders: false } }, actor, version, initializeNewProducts);
}
