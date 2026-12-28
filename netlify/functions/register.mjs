import { json, identity, isAdmin, unauthorized, forbidden, sameOrigin, invalidBody } from '../lib/api.mjs';
import { getCatalog } from '../lib/db.mjs';
import { id, integer, barcode, object, text, readJSON, returnRequest } from '../lib/validation.mjs';
import { MAX_STOCK, MAX_VARIANTS, variantKey } from '../lib/commerce.mjs';
import {
  beirutDay, registerData, saveDraft, cashIn, updateRegisterProduct, getSale, mayViewSale,
  visibleSale, registerHistory, registerAlerts, registerSummary, returnSale, setExchangeRate, recordOffline
} from '../lib/register.mjs';
import { saleId, receiptCode } from '../lib/receipt-access.mjs';
import Sales from '../../sales.js';

function response(result) {
  if (!result.error) return json(result);
  const { status, ...body } = result;
  return json(body, status);
}
function period(value) {
  if (!/^20\d{2}(-(?:0[1-9]|1[0-2]))?(-(?:0[1-9]|[12]\d|3[01]))?$/.test(value)) return false;
  if (value.length !== 10) return value.length === 4 || value.length === 7;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}
const optionalMoney = (value) => value === undefined || value === null || Sales.isCents(value);
const scanCode = (value) => typeof value === 'string' && value.length <= 512 && !/[<>\x00-\x1f\x7f]/.test(value);
const saleItems = (items) => Array.isArray(items) && items.length <= 100 &&
  items.every(item => object(item) && id(item.id) && integer(item.qty, 1, 9999) &&
    text(item.size ?? '', 20) && (!item.color || id(item.color)) && integer(item.discount, 0, 10000) && Sales.isCents(item.unitCents)) &&
  new Set(items.map(item => item.id + '|' + variantKey(item))).size === items.length;
const OFFLINE_DAYS = 30;
// A device clock may run a few minutes ahead.
const soldAt = (value) => typeof value === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(value) &&
  Date.parse(value) <= Date.now() + 600000 && Date.parse(value) > Date.now() - OFFLINE_DAYS * 86400000;
const version = (value) => integer(value, 0, 1000000000);

export default async function register(req) {
  if (!sameOrigin(req)) return forbidden();
  const url = new URL(req.url);
  try {
    const actor = await identity(req);
    if (!actor) return unauthorized();
    if (req.method === 'GET') {
      const view = url.searchParams.get('view');
      if (!view) return json(await registerData(actor, await getCatalog()));
      if (view === 'summary') return json(await registerSummary(actor));
      if (view === 'alerts') return isAdmin(actor) ? json({ alerts: await registerAlerts() }) : forbidden();
      if (view === 'history') {
        const today = beirutDay();
        const selected = url.searchParams.get('period') || today;
        const month = url.searchParams.get('month') || (selected.length >= 7 ? selected.slice(0, 7) : selected + '-01');
        const page = Number(url.searchParams.get('page') ?? '1');
        if (!period(selected) || !period(month) || month.length !== 7 || !integer(page, 1, 1000000)) {
          return json({ error: 'Choose a valid reporting period.' }, 400);
        }
        return json(await registerHistory(actor, { period: selected, month, page }));
      }
      const key = url.searchParams.get('id');
      if (view !== 'invoice' || !saleId(key)) return json({ error: 'Choose a valid invoice.' }, 400);
      const sale = await getSale(key);
      return mayViewSale(sale, actor) ? json({ sale: visibleSale(sale, isAdmin(actor)) }) : json({ error: 'Invoice not found.' }, 404);
    }

    if (!['PUT', 'POST', 'PATCH'].includes(req.method)) return json({ error: 'Method not allowed.' }, 405);
    let input;
    try { input = await readJSON(req, 40960); } catch (error) { return invalidBody(error); }
    if (req.method === 'PUT') {
      if (!saleId(input.id) || !version(input.version) || !saleItems(input.items)) {
        return json({ error: 'Review the items and quantities.' }, 400);
      }
      return response(await saveDraft(actor, await getCatalog(), input));
    }

    if (req.method === 'PATCH') {
      if (!isAdmin(actor)) return forbidden();
      const changes = input.changes ?? {};
      if (!id(input.id) || !saleId(input.requestId) || !object(changes) ||
          (input.add === undefined && !Object.keys(changes).length) ||
          (input.add !== undefined && !integer(input.add, 0, MAX_STOCK)) ||
          !optionalMoney(changes.costCents) || !optionalMoney(changes.storePriceCents) ||
          (changes.barcode !== undefined && !barcode(changes.barcode)) ||
          (changes.serial !== undefined && !barcode(changes.serial)) ||
          (changes.qrCode !== undefined && !scanCode(changes.qrCode)) ||
          (changes.variantCodes !== undefined && !(object(changes.variantCodes) && Object.keys(changes.variantCodes).length <= MAX_VARIANTS &&
            Object.entries(changes.variantCodes).every(([key, code]) => key.length <= 62 && key.includes('|') && barcode(code))))) {
        return json({ error: 'Review the stock quantity, item codes and dollar amounts.' }, 400);
      }
      if (changes.qrCode !== undefined) changes.qrCode = changes.qrCode.trim();
      return response(await updateRegisterProduct(actor, await getCatalog(), { ...input, changes }));
    }

    if (input.action === 'share' && saleId(input.id)) {
      const sale = await getSale(input.id);
      if (!mayViewSale(sale, actor)) return json({ error: 'Invoice not found.' }, 404);
      const link = new URL('/r/' + await receiptCode(input.id), url.origin);
      return json({ link: link.href });
    }
    if (input.action === 'return') {
      if (!isAdmin(actor)) return forbidden();
      const request = returnRequest(input);
      if (!saleId(input.id) || !request) return json({ error: 'Choose the items and refund amount.' }, 400);
      return response(await returnSale(actor, input.id, request));
    }
    if (input.action === 'rate') {
      if (!isAdmin(actor)) return forbidden();
      if (!Sales.validRate(input.lbpPerUsd)) return json({ error: 'Enter how many Lebanese pounds equal 1 US dollar, between 1,000 and 10,000,000.' }, 400);
      return response(await setExchangeRate(actor, input.lbpPerUsd));
    }
    if (input.action === 'offline') {
      if (input.staffId !== actor.staffId) return json({ error: 'Sign in as the person who made this sale to sync it.' }, 409);
      if (!saleId(input.id) || !saleItems(input.items) || !input.items.length || !input.items.every(item => text(item.name, 300, 1)) ||
          !Sales.isCents(input.expectedCents) || !Sales.isCents(input.cashCents) ||
          (input.cashLbp !== undefined && !integer(input.cashLbp, 0, 100000000000)) ||
          (input.rate !== undefined && !Sales.validRate(input.rate)) ||
          (input.changeIn !== undefined && !['usd', 'lbp'].includes(input.changeIn))) {
        return json({ error: 'This offline sale is incomplete.' }, 400);
      }
      if (!soldAt(input.soldAt)) return json({ error: `Check the date on this device. Offline sales sync for ${OFFLINE_DAYS} days.` }, 400);
      return response(await recordOffline(actor, await getCatalog(), input));
    }
    if (input.action !== 'cash' || !saleId(input.id) || !version(input.version) ||
        !Sales.isCents(input.expectedCents) || !Sales.isCents(input.cashCents) ||
        (input.cashLbp !== undefined && !integer(input.cashLbp, 0, 100000000000)) ||
        (input.rate !== undefined && !Sales.validRate(input.rate)) ||
        (input.changeIn !== undefined && !['usd', 'lbp'].includes(input.changeIn))) {
      return json({ error: 'Review the sale amount and cash received.' }, 400);
    }
    return response(await cashIn(actor, await getCatalog(), input));
  } catch (error) {
    console.error('Register request failed', error?.name);
    return json({ error: 'Store checkout is temporarily unavailable. Retry using the same draft.' }, 503);
  }
}

export const config = { path: '/api/register' };
