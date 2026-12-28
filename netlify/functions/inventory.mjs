import { json, identity, isAdmin, unauthorized, forbidden, sameOrigin, invalidBody } from '../lib/api.mjs';
import { getCatalog } from '../lib/db.mjs';
import {
  adjustStock, adjustVariants, setLowStock, commerce, lowStockLevels, inventoryFor, publicStock, MAX_STOCK, MAX_VARIANTS
} from '../lib/commerce.mjs';
import { id, integer, barcode, object, readJSON } from '../lib/validation.mjs';

const quantities = (value) => object(value) && Object.keys(value).length > 0 && Object.keys(value).length <= MAX_VARIANTS &&
  Object.entries(value).every(([key, count]) => key.length <= 62 && key.includes('|') && integer(count, 0, MAX_STOCK));

// Low-stock alerts are for admins. Other staff see the counts only.
const forStaff = (products, user) => isAdmin(user) ? products : products.map(({ low, lowAt, ...product }) => product);

export default async (req) => {
  if (!sameOrigin(req)) return forbidden();
  const url = new URL(req.url);
  try {
    if (req.method === 'GET' && url.searchParams.has('availability')) {
      return json(await publicStock());
    }

    const user = await identity(req);
    if (!user) return unauthorized();
    const catalog = await getCatalog();
    const products = catalog?.products || [];
    if (req.method === 'GET') {
      return json({
        products: forStaff(await inventoryFor(products, true, catalog?.colors), user),
        ...(isAdmin(user) ? { lowStock: lowStockLevels(await commerce()) } : {})
      });
    }
    if (req.method !== 'PATCH') return json({ error: 'Method not allowed' }, 405);

    let body;
    try { body = await readJSON(req, 40960); } catch (error) { return invalidBody(error); }
    const special = ['counts', 'addCounts', 'single', 'lowAt', 'levels'].some(key => body[key] !== undefined);
    if ((body.add !== undefined || special) && !isAdmin(user)) return forbidden();
    if (body.levels !== undefined) {
      const { product, variant } = object(body.levels) ? body.levels : {};
      if (!integer(product, 0, 10000) || !integer(variant, 0, 10000)) return json({ error: 'Enter whole numbers for the alert levels' }, 400);
      await setLowStock({ levels: { product, variant } });
      return json({ ok: true, lowStock: { product, variant } });
    }
    if (special) {
      const product = id(body.id) && products.find((item) => item.id === body.id);
      if (!product) return json({ error: 'Product not found' }, 404);
      let result;
      if (body.lowAt !== undefined) {
        if (body.lowAt !== null && !integer(body.lowAt, 0, 10000)) return json({ error: 'Enter a whole number for the alert level' }, 400);
        result = await setLowStock({ id: product.id, lowAt: body.lowAt });
      } else {
        const { counts, addCounts: add, expected = null, single, requestId } = body;
        if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId) ||
            [counts, add, single].filter(value => value !== undefined).length !== 1 ||
            (single !== undefined && single !== true) || (counts !== undefined && !quantities(counts)) ||
            (add !== undefined && !quantities(add)) || (expected !== null && !integer(expected, 0, MAX_STOCK))) {
          return json({ error: 'Enter whole numbers for each size and color' }, 400);
        }
        result = await adjustVariants(product, { counts, add, expected, single }, requestId);
      }
      if (result.error) { const { status, ...problem } = result; return json(problem, status); }
      const [item] = await inventoryFor([product], true, catalog.colors);
      return json({ product: item });
    }
    if (!id(body.id) || typeof body.requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(body.requestId) ||
        (body.add === undefined && body.barcode === undefined) ||
        (body.add !== undefined && !integer(body.add, 0, MAX_STOCK)) ||
        (body.barcode !== undefined && !barcode(body.barcode))) {
      return json({ error: 'Enter a whole stock quantity or a valid barcode' }, 400);
    }
    const product = products.find((item) => item.id === body.id);
    if (!product) return json({ error: 'Product not found' }, 404);
    const { status, ...result } = await adjustStock(body.id, body.add, body.barcode, body.requestId);
    if (result.error) return json(result, status);
    const [item] = forStaff(await inventoryFor([product], true, catalog.colors), user);
    return json({ product: item });
  } catch {
    return json({ error: 'Inventory is temporarily unavailable. Please try again.' }, 503);
  }
};

export const config = { path: '/api/inventory' };
