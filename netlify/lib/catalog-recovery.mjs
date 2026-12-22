import { createHash, randomUUID } from 'node:crypto';
import { purgeCache } from '@netlify/functions';
import { getCatalog, setCatalog, transact, getSetting } from './db.mjs';

const LOCK = 'catalog-writer-v1';
const TRASH = 'catalog-trash-v1';
const WINDOW = 48 * 60 * 60 * 1000;
const failure = (message, status) => Object.assign(new Error(message), { status });
const active = (rows) => (rows || []).filter(row => Date.now() - Date.parse(row.deletedAt) < WINDOW);
export const catalogVersion = (catalog) => createHash('sha256').update(JSON.stringify(catalog)).digest('hex');

async function catalogUpdate(operation) {
  const lease = randomUUID();
  const acquired = await transact(LOCK, (state) => {
    if (state?.until > Date.now()) return { result: false };
    return { value: { lease, until: Date.now() + 120_000 }, result: true };
  });
  if (!acquired) throw failure('Another catalogue update is in progress. Try again shortly.', 409);
  try {
    const previous = await getCatalog();
    const result = await operation(previous);
    let purged = true;
    try { await purgeCache({ tags: ['catalog'] }); } catch { purged = false; }
    return { ...result, purged };
  } finally {
    await transact(LOCK, state => state?.lease === lease ? { value: {} } : {}).catch(() => {});
  }
}

async function saveWithTrash(next, previous, actor) {
  const kept = new Set(next.products.map(product => product.id));
  const removed = (previous?.products || []).filter(product => !kept.has(product.id));
  const deletedAt = new Date().toISOString();
  if (removed.length) {
    await transact(TRASH, state => ({
      value: { rows: [
        ...active(state?.rows).filter(row => !kept.has(row.id) && !removed.some(product => product.id === row.id)),
        ...removed.map(product => ({
          id: product.id, product, deletedAt, deletedBy: actor.username,
          category: previous.cats.find(category => category.id === product.cat),
          colors: Object.fromEntries(product.colors.map(key => [key, previous.colors[key]]).filter(([, color]) => color))
        }))
      ] }
    }));
  }
  await setCatalog(next);
}

export function publishCatalog(catalog, actor, version, initialize) {
  return catalogUpdate(async previous => {
    if (version && catalogVersion(previous) !== version) {
      throw failure('The catalogue changed in another session. Reload before publishing your edits.', 409);
    }
    const ids = new Set((previous?.products || []).map(product => product.id));
    await initialize(catalog.products.filter(product => !ids.has(product.id)).map(product => product.id));
    const next = { ...catalog, updatedAt: new Date().toISOString() };
    await saveWithTrash(next, previous, actor);
    return { updatedAt: next.updatedAt, version: catalogVersion(await getCatalog()) };
  });
}

export async function deletedProducts() {
  const [saved, catalog] = await Promise.all([getSetting(TRASH), getCatalog()]);
  const ids = new Set((catalog?.products || []).map(product => product.id));
  return active(saved?.rows).filter(row => !ids.has(row.id)).map(({ id, product, deletedAt, deletedBy }) => ({
    id, name: product.en, deletedAt, deletedBy, expiresAt: new Date(Date.parse(deletedAt) + WINDOW).toISOString()
  })).sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
}

export function restoreProduct(id, actor) {
  return catalogUpdate(async catalog => {
    const rows = active((await getSetting(TRASH))?.rows);
    const item = rows.find(row => row.id === id);
    if (!item) throw failure('This product is outside the 48-hour restore window.', 404);
    if (!catalog || catalog.products.some(product => product.id === id)) throw failure('This product is already in the catalogue.', 409);
    const next = {
      ...catalog, updatedAt: new Date().toISOString(), products: [...catalog.products, item.product],
      colors: { ...item.colors, ...catalog.colors }
    };
    if (!next.cats.some(category => category.id === item.product.cat)) {
      if (!item.category || next.cats.length >= 100) throw failure('Restore the product category first.', 409);
      next.cats = [...next.cats, item.category];
    }
    if (next.products.length > 2500 || Object.keys(next.colors).length > 500) throw failure('The catalogue is at its item limit.', 409);
    await saveWithTrash(next, catalog, actor);
    return { updatedAt: next.updatedAt };
  });
}
