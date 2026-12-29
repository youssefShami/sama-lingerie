import { json, identity, isAdmin, unauthorized, forbidden, sameOrigin, invalidBody } from '../lib/api.mjs';
import { getCatalog, backend } from '../lib/db.mjs';
import { initializeNewProducts } from '../lib/commerce.mjs';
import { id, text, integer, object, imageURL, readJSON } from '../lib/validation.mjs';
import { publishCatalog, catalogVersion } from '../lib/catalog-recovery.mjs';
import Sales from '../../sales.js';

const CACHE = {
  'cache-control': 'public, max-age=0, must-revalidate',
  'netlify-cdn-cache-control': 'public, durable, s-maxage=86400, stale-while-revalidate=60',
  'netlify-cache-tag': 'catalog'
};

const bilingual = (row, limit) => object(row) && text(row.en, limit) && text(row.ar, limit);
const fields = (row, allowed) => Object.fromEntries(allowed.filter((key) => Object.hasOwn(row, key)).map((key) => [key, row[key]]));
const amount = (value) => typeof value === 'number' && value >= 0 && Sales.isCents(Sales.toCents(value)) &&
  Math.abs(value * 100 - Sales.toCents(value)) < 0.00001;
const optionalText = (value, max) => value == null || text(value, max);
const validCopy = (copy) => object(copy) && Object.entries(copy).every(([lang, values]) =>
  ['en', 'ar'].includes(lang) && object(values) && Object.keys(values).length <= 350 &&
  Object.entries(values).every(([key, value]) => /^[a-z][a-z0-9]*(\.[a-z0-9]+){1,3}$/i.test(key) && text(value, 1600))
);

function validate(c) {
  if (!Array.isArray(c.cats) || c.cats.length > 100 || !Array.isArray(c.products) || c.products.length > 2500 ||
      !Array.isArray(c.deals) || c.deals.length > 100 || !object(c.colors) || Object.keys(c.colors).length > 500 ||
      !object(c.about)) return 'Invalid catalogue structure';

  const categoryIds = new Set();
  for (const category of c.cats) {
    if (!bilingual(category, 120) || !id(category.id) || category.id === 'all' || categoryIds.has(category.id)) return 'Invalid category';
    categoryIds.add(category.id);
  }
  for (const [key, color] of Object.entries(c.colors)) {
    if (!id(key) || !bilingual(color, 80) || !/^#[0-9a-f]{6}$/i.test(color.hex)) return 'Invalid color';
  }

  const productIds = new Set();
  for (const p of c.products) {
    if (!bilingual(p, 180) || !id(p.id) || productIds.has(p.id) || !categoryIds.has(p.cat) ||
        !amount(p.price) || (p.old != null && (!amount(p.old) || p.old <= p.price)) ||
        !imageURL(p.img) || !imageURL(p.thumb, true) ||
        !Array.isArray(p.imgs) || p.imgs.length > 4 || !p.imgs.every((url) => imageURL(url)) ||
        !Array.isArray(p.sizes) || p.sizes.length > 40 || !p.sizes.every((v) => text(v, 20, 1) && !/[\r\n\t]/.test(v)) ||
        !Array.isArray(p.colors) || p.colors.length > 80 || !p.colors.every((v) => id(v) && Object.hasOwn(c.colors, v)) ||
        (p.colorImgs != null && (!object(p.colorImgs) || !Object.entries(p.colorImgs).every(([key, url]) => p.colors.includes(key) && imageURL(url)))) ||
        !optionalText(p.den, 3000) || !optionalText(p.dar, 3000) || !['', 'new', 'bestseller', 'bundle', undefined].includes(p.tag) ||
        (p.stock !== undefined && typeof p.stock !== 'boolean') || (p.hidden !== undefined && typeof p.hidden !== 'boolean') ||
        (p.created !== undefined && !integer(p.created, 0, 9999999999999))) return 'Invalid product details';
    productIds.add(p.id);
  }
  for (const deal of c.deals) {
    if (!bilingual(deal, 180) || !id(deal.id) || !optionalText(deal.sub_en, 500) || !optionalText(deal.sub_ar, 500) ||
        (deal.cat && deal.cat !== 'all' && !id(deal.cat))) return 'Invalid offer card';
  }
  const { about } = c;
  if ((about.copy !== undefined && !validCopy(about.copy)) ||
      (about.deliveryFeeCents != null && !Sales.isCents(about.deliveryFeeCents)) ||
      !imageURL(about.img, true) || !imageURL(about.img2, true) ||
      !['title', 'body', 'cap', 'story'].every((key) => about[key] == null || bilingual(about[key], 8000))) return 'Invalid storefront settings';
  if (about.pillars !== undefined && (!Array.isArray(about.pillars) || about.pillars.length > 8 ||
      !about.pillars.every((row) => bilingual(row, 180) && optionalText(row.den, 1000) && optionalText(row.dar, 1000)))) return 'Invalid About section';
  if (about.collectionTargets !== undefined && (!object(about.collectionTargets) || !Object.entries(about.collectionTargets).every(
    ([card, category]) => Object.hasOwn(Sales.collectionCards, card) && (category === 'all' || categoryIds.has(category))
  ))) return 'Invalid collection link';
  if (about.contact !== undefined && (!object(about.contact) ||
      typeof about.contact.whatsapp !== 'string' || typeof about.contact.instagram !== 'string' ||
      !/^[1-9][0-9]{7,14}$/.test(about.contact.whatsapp || '') ||
      !/^[a-zA-Z0-9_](?:[a-zA-Z0-9_.]{0,28}[a-zA-Z0-9_])?$/.test(about.contact.instagram || '')
  )) return 'Enter a valid international WhatsApp number and Instagram profile';
  return null;
}

function publicCatalog(c) {
  const about = fields(c.about || {}, ['title','body','cap','story','img','img2','pillars','copy','collectionTargets','deliveryFeeCents']);
  if (c.about?.contact) about.contact = fields(c.about.contact, ['whatsapp', 'instagram']);
  return {
    cats: c.cats.map(row => fields(row, ['id','en','ar'])),
    products: c.products.map(row => fields(row, ['id','cat','en','ar','price','old','img','thumb','imgs','sizes','colors','colorImgs','tag','den','dar','stock','hidden','created'])),
    deals: c.deals.map(row => fields(row, ['id','en','ar','sub_en','sub_ar','cat'])),
    colors: Object.fromEntries(Object.entries(c.colors).map(([key, color]) => [key, fields(color, ['en','ar','hex'])])),
    about, ...(c.updatedAt ? { updatedAt: c.updatedAt } : {})
  };
}

export default async (req) => {
  if (req.method === 'GET') {
    try {
      const data = await getCatalog();
      return data ? json({ ...publicCatalog(data), backend, version: catalogVersion(data) }, 200, CACHE) : json({ empty: true, backend, version: catalogVersion(null) }, 404, CACHE);
    } catch { return json({ error: 'Catalogue temporarily unavailable' }, 503); }
  }
  if (req.method !== 'PUT') return json({ error: 'Method not allowed' }, 405);
  if (!sameOrigin(req)) return forbidden();
  const actor = await identity(req);
  if (!actor) return unauthorized();
  if (!isAdmin(actor)) return forbidden();

  let body;
  try { body = await readJSON(req, 1500000); } catch (error) { return invalidBody(error); }
  const problem = validate(body);
  if (problem) return json({ error: problem }, 400);
  try {
    const result = await publishCatalog(publicCatalog(body), actor, req.headers.get('x-catalog-version'), initializeNewProducts);
    return json({ ok: true, ...result, backend });
  } catch (error) {
    return json({ error: error.status ? error.message : 'Catalogue temporarily unavailable' }, error.status || 503);
  }

};

export const config = { path: '/api/catalog' };
