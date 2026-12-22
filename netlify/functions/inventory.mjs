import { json, identity, isAdmin, unauthorized, forbidden, sameOrigin, invalidBody } from '../lib/api.mjs';
import { getCatalog } from '../lib/db.mjs';
import { adjustStock, inventoryFor, publicAvailability, MAX_STOCK } from '../lib/commerce.mjs';
import { id, integer, barcode, readJSON } from '../lib/validation.mjs';

export default async (req) => {
  if (!sameOrigin(req)) return forbidden();
  const url = new URL(req.url);
  try {
    if (req.method === 'GET' && url.searchParams.has('availability')) {
      return json({ available: await publicAvailability() });
    }

    const user = await identity(req);
    if (!user) return unauthorized();
    const products = (await getCatalog())?.products || [];
    if (req.method === 'GET') return json({ products: await inventoryFor(products, true) });
    if (req.method !== 'PATCH') return json({ error: 'Method not allowed' }, 405);

    let body;
    try { body = await readJSON(req, 2048); } catch (error) { return invalidBody(error); }
    if (body.add !== undefined && !isAdmin(user)) return forbidden();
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
    const [item] = await inventoryFor([product], true);
    return json({ product: item });
  } catch {
    return json({ error: 'Inventory is temporarily unavailable. Please try again.' }, 503);
  }
};

export const config = { path: '/api/inventory' };
