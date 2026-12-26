import { gzipSync } from 'node:zlib';
import { accountDiagnostics } from '../lib/accounts.mjs';
import { json, identity, unauthorized, forbidden, sameOrigin, invalidBody } from '../lib/api.mjs';
import { backend, getCatalog, getSetting } from '../lib/db.mjs';
import { catalogVersion, deletedProducts, restoreProduct } from '../lib/catalog-recovery.mjs';
import { backupHistory, queueBackup, readBackup, exportBackup, downloadPhoto, restoreBackupCatalog } from '../lib/backups.mjs';
import { id, readJSON } from '../lib/validation.mjs';

function attachment(data, filename, mime) {
  return new Response(data, { headers: {
    'content-type': mime, 'content-disposition': 'attachment; filename="' + filename + '"',
    'cache-control': 'no-store', 'x-content-type-options': 'nosniff'
  } });
}

export default async (req, context) => {
  if (!sameOrigin(req)) return forbidden();
  const actor = await identity(req);
  if (!actor) return unauthorized();
  if (actor.role !== 'superadmin') return forbidden();
  const params = new URL(req.url).searchParams;
  try {
    if (req.method === 'GET') {
      if (params.has('backup')) {
        const name = params.get('backup');
        const snapshot = await readBackup(name);
        if (!snapshot) return json({ error: 'Backup is unavailable' }, 404);
        if (params.has('photo')) {
          const key = params.get('photo');
          const file = await downloadPhoto(snapshot, key);
          if (params.has('verify')) return file ? json({verified:true}) : json({error:'Missing or damaged photo'},409);
          return file ? attachment(file.data, key, 'application/octet-stream') : json({ error: 'Photo is unavailable in this backup' }, 404);
        }
        if (params.has('download')) {
          return attachment(gzipSync(JSON.stringify(exportBackup(snapshot), null, 2)), 'sama-' + name + '.json.gz', 'application/gzip');
        }
        const current = await getCatalog();
        const before = new Map((current?.products || []).map(p=>[p.id,p]));
        const after = new Map((snapshot.catalog?.products || []).map(p=>[p.id,p]));
        const preview = {added:[...after.keys()].filter(id=>!before.has(id)).length, removed:[...before.keys()].filter(id=>!after.has(id)).length,
          changed:[...after.keys()].filter(id=>before.has(id)&&JSON.stringify(before.get(id))!==JSON.stringify(after.get(id))).length};
        return json({ capturedAt: snapshot.capturedAt, products: after.size,
          canRestore: Boolean(snapshot.catalog), photos: snapshot.photos.map(({ key }) => key), preview,
          counts: { orders: Object.keys(snapshot.settings?.['commerce-v1']?.orders || {}).length + (snapshot.legacyOrders || []).length,
            sales: Object.keys(snapshot.settings?.['commerce-v1']?.posSales || {}).length,
            staff: Object.keys(snapshot.settings?.['accounts-v1']?.users || {}).length },
          version: catalogVersion(current) });
      }

      const [history, trash, accounts, catalog, commerce] = await Promise.all([
        backupHistory(), deletedProducts(), accountDiagnostics(), getCatalog(), getSetting('commerce-v1')
      ]);
      return json({ history, trash, ...accounts, diagnostics: {
        backend, cataloguePublished: Boolean(catalog), catalogueUpdatedAt: catalog?.updatedAt || null,
        products: catalog?.products.length || 0, trackedStock: Object.keys(commerce?.inventory || {}).length,
        deployment: context.deploy?.id || null, lastBackupAt: history.find(job => job.status === 'ready')?.finishedAt || null
      } });
    }
    if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
    let body;
    try { body = await readJSON(req, 1024); } catch (error) { return invalidBody(error); }
    if (body.action === 'backup') {
      const recent = (await backupHistory()).find(job => ['queued', 'running'].includes(job.status));
      if (recent) return json({ accepted: true, id: recent.id }, 202);
      return json({ accepted: true, id: await queueBackup(context, actor.username) }, 202);
    }
    if (body.action === 'restore-product' && id(body.id)) return json(await restoreProduct(body.id, actor));
    if (body.action === 'restore-catalogue' && body.confirm === 'RESTORE' && typeof body.version === 'string' &&
        /^[a-f0-9]{64}$/.test(body.version)) {
      const snapshot = await readBackup(body.id);
      if (!snapshot) return json({ error: 'Backup is unavailable' }, 404);
      return json(await restoreBackupCatalog(snapshot, actor, body.version));
    }
    return json({ error: 'Invalid request' }, 400);
  } catch (error) {
    if (error.status) return json({ error: error.message }, error.status);
    console.error('Sama owner operation failed', error?.name);
    return json({ error: 'The Superadmin operation is temporarily unavailable' }, 503);
  }
};

export const config = { path: '/api/owner' };
