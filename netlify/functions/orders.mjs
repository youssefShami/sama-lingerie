// Public checkout and role-gated order management.
import { randomBytes } from 'node:crypto';
import { json, identity, isAdmin, unauthorized, forbidden, sameOrigin, invalidBody, makeChallenge, verifyChallenge } from '../lib/api.mjs';
import { getCatalog, orderForCheckout } from '../lib/db.mjs';
import { managedOrder, placeOrder, allOrders, changeOrderStatus, returnOrderItems, markPhoneVerified } from '../lib/commerce.mjs';
import { overLimit } from '../lib/limits.mjs';
import { checkPhone, phoneCheckOn } from '../lib/phone-check.mjs';
import { checkSms, deviceCookie, deviceOf, smsCheckOn } from '../lib/sms-check.mjs';
import { isWaiting, messageCheckOn, waitForMessage, waitingRef, waitingState } from '../lib/whatsapp-orders.mjs';
import { id, text, integer, object, readJSON, returnRequest } from '../lib/validation.mjs';
import Sales from '../../sales.js';

const statuses = ['new', 'confirmed', 'delivered', 'cancelled'];
// Mobile networks share one address between many customers, so the address limit is the looser one.
const ORDERS_PER_HOUR = { address: 10, phone: 5 };
const validOrderId = (value) => typeof value === 'string' && /^(?:\d{1,18}|[a-f0-9]{24})$/.test(value);
const validVariant = (item) => object(item) && id(item.id) && text(item.size, 20) &&
  (item.color === '' || id(item.color)) && integer(item.qty, 1, 20);
const variant = ({ id, size, color, qty }) => ({ id, size, color, qty });
const newRef = () => {
  const date = new Date().toISOString().slice(2, 7).replace('-', '');
  return 'SM-' + date + '-' + randomBytes(4).toString('hex').toUpperCase();
};
const orderView = (stored) => {
  const { ip, ua, captcha_seed, deducted, ...visible } = Sales.storedOrder(stored);
  return visible;
};
const errorResponse = ({ status, ...body }) => json(body, status);

function receipt(stored, status) {
  const { ref, id, total, items, created_at, subtotalCents, deliveryFeeCents, totalCents, deliveryZone, phoneVerified } = orderView(stored);
  return json({ ok: true, ref, id, total, items, created_at, subtotalCents, deliveryFeeCents, totalCents, deliveryZone, ...(phoneVerified ? { phoneVerified } : {}) }, status);
}

function previousReceipt(stored, request) {
  const order = orderView(stored);
  const sameCustomer = ['name', 'phone', 'address', 'notes', 'lang', 'deliveryZone'].every(
    (key) => (order[key] ?? '') === request[key]
  );
  const sameItems = JSON.stringify(order.items.map(variant)) === JSON.stringify(request.items);
  return sameCustomer && sameItems
    ? receipt(stored, 200)
    : json({ error: 'Verification is already associated with another order', code: 'captcha' }, 409);
}

async function tooManyOrders(ip, phone) {
  const digits = phone.replace(/\D/g, '').slice(-8);
  if (ip && ip !== 'unknown' && await overLimit('order-address', ip, ORDERS_PER_HOUR.address, 3600)) return true;
  return overLimit('order-phone', digits, ORDERS_PER_HOUR.phone, 3600);
}

async function checkout(req, ip, device) {
  let body;
  try { body = await readJSON(req, 24576); } catch (error) { return invalidBody(error); }
  if (body.website) return json({ error: 'Invalid order' }, 400);
  if (body.started != null && (!integer(body.started, 0, Date.now()) || Date.now() - body.started < 2500)) {
    return json({ error: 'Please wait before confirming' }, 400);
  }
  const capErr = await verifyChallenge(body.captcha);
  if (capErr) return json({ error: capErr, code: 'captcha' }, 400);
  if (!text(body.name, 80, 2) || /[\r\n\t]/.test(body.name)) return json({ error: 'Enter a name', field: 'name' }, 400);
  if (!text(body.phone, 32, 7) || !/^\+?[\d .()-]+$/.test(body.phone.trim()) || !/^\d{7,15}$/.test(body.phone.replace(/\D/g, ''))) {
    return json({ error: 'Enter a valid phone number', field: 'phone' }, 400);
  }
  if (!text(body.address, 300, 6)) return json({ error: 'Enter a delivery address', field: 'address' }, 400);
  if (!text(body.notes ?? '', 500)) return json({ error: 'Review your order notes', field: 'notes' }, 400);
  if (body.lang !== undefined && !['ar', 'en'].includes(body.lang)) return json({ error: 'Invalid language' }, 400);
  if (!Array.isArray(body.items) || !body.items.length || body.items.length > 40 || !body.items.every(validVariant)) {
    return json({ error: 'Review the items in your bag', field: 'items' }, 400);
  }
  const deliveryZone = body.deliveryZone ?? '';
  if ((body.quote || deliveryZone) && !Sales.zones.includes(deliveryZone)) {
    return json({ error: 'Select a delivery area', field: 'deliveryZone' }, 400);
  }
  if (body.quote != null && (!object(body.quote) || !Sales.isCents(body.quote.subtotalCents) ||
      (body.quote.deliveryFeeCents !== null && !Sales.isCents(body.quote.deliveryFeeCents)))) {
    return json({ error: 'Invalid order total', field: 'items' }, 400);
  }

  const requested = {
    name: body.name.trim(), phone: body.phone.trim().replace(/[^\d+ ]/g, ''), address: body.address.trim(),
    notes: (body.notes ?? '').trim(), lang: body.lang || 'en', deliveryZone, items: body.items.map(variant)
  };
  const seed = body.captcha.seed;
  const previous = await managedOrder(seed) || await orderForCheckout(seed);
  if (previous) return previousReceipt(previous, requested);
  const byMessage = messageCheckOn();
  const replaces = byMessage && typeof body.replaces === 'string' && /^[a-f0-9]{24}$/.test(body.replaces) && body.replaces !== seed ? body.replaces : '';
  // The message for the first version arrived while the customer was still changing it.
  const arrived = replaces && await managedOrder(replaces);
  if (arrived) return receipt(arrived, 200);

  // Only the catalogue determines product availability, variant names and prices.
  const catalog = await getCatalog();
  const products = new Map((catalog?.products || []).map((product) => [product.id, product]));
  const items = [];
  for (const it of requested.items) {
    const p = products.get(it.id);
    if (!p || p.hidden) return json({ error: 'A product is no longer listed', field: 'items' }, 400);
    if (p.stock === false || (p.sizes?.length && !p.sizes.includes(it.size)) ||
        (p.colors?.length && !p.colors.includes(it.color))) return json({ error: 'A product option is unavailable', id: p.id }, 409);
    const color = catalog.colors?.[it.color];
    items.push({
      ...it, name_en: p.en, name_ar: p.ar, color_en: color?.en || '', color_ar: color?.ar || '',
      price: Number(p.price), img: (p.colorImgs && Object.hasOwn(p.colorImgs, it.color) && p.colorImgs[it.color]) || p.thumb || p.img
    });
  }
  const prices = Sales.quote(Sales.subtotalOf(items), catalog?.about?.deliveryFeeCents, deliveryZone);
  if (!Sales.isCents(prices.totalCents)) return json({ error: 'Order amount is out of range', field: 'items' }, 400);
  if (body.quote
    ? body.quote.deliveryFeeCents !== prices.deliveryFeeCents || body.quote.subtotalCents !== prices.subtotalCents
    : prices.deliveryFeeCents !== null) {
    return json({ error: 'Review the updated total', code: 'quote_changed', quote: prices }, 409);
  }

  let phone = null;
  if (phoneCheckOn()) {
    if (body.phoneCode != null && !/^\d{6}$/.test(body.phoneCode)) return json({ error: 'Enter the 6-digit code', code: 'verify_phone', reason: 'wrong' }, 403);
    phone = await checkPhone({
      phone: requested.phone, seed, lang: requested.lang, ip, code: body.phoneCode, resend: body.phoneResend === true, skip: body.phoneSkip === true
    });
    if (phone.ask) return json({ error: 'Confirm your phone number', code: 'verify_phone', ...phone.ask }, 403);
  }

  if (smsCheckOn()) {
    const { phoneCode: code, phoneRobot: robot } = body;
    if (code != null && !/^\d{6}$/.test(code)) return json({ error: 'Enter the 6-digit code', code: 'verify_phone', channel: 'sms', reason: 'wrong' }, 403);
    if (robot != null && !text(robot, 8000, 1)) return json({ error: 'Confirm your phone number', code: 'verify_phone', channel: 'sms', reason: 'busy' }, 403);
    // Nobody can go on without a code here: the owner wants verified orders only.
    phone = await checkSms({ phone: requested.phone, device, lang: requested.lang, ip, code, resend: body.phoneResend === true, robot });
    if (phone.ask) return json({ error: 'Confirm your phone number', code: 'verify_phone', ...phone.ask }, 403);
  }

  // Counted last, so a corrected mistake or a retry of the same order never uses up the limit.
  if (!(byMessage && await isWaiting(replaces || seed)) && await tooManyOrders(ip, requested.phone)) {
    return json({ error: 'Too many orders. Try again in an hour, or ask us on WhatsApp.', code: 'limit' }, 429);
  }

  const { deliveryZone: zone, items: variants, ...customer } = requested;
  const now = new Date().toISOString();
  const order = {
    ...customer, id: seed, ref: byMessage ? waitingRef(seed) : newRef(), status: 'new', created_at: now, updated_at: now,
    items: { lines: items, subtotalCents: prices.subtotalCents, deliveryFeeCents: prices.deliveryFeeCents, deliveryZone: zone },
    total: prices.totalCents / 100, ...(phone ? { phoneVerified: phone.verified } : {})
  };
  if (byMessage) {
    const wait = await waitForMessage(order, replaces);
    return wait ? json({ ok: true, verify: wait }, 202) : json({ error: 'Too many orders. Ask us on WhatsApp.', code: 'limit' }, 429);
  }
  const result = await placeOrder(order);
  if (result.error) return errorResponse(result);
  return result.existing ? previousReceipt(result.existing, requested) : receipt(result.order, 201);
}

export default async (req, context) => {
  const url = new URL(req.url);
  if (!sameOrigin(req)) return forbidden();

  try {
    if (req.method === 'GET' && url.searchParams.has('challenge')) return json({ ...await makeChallenge(), ...(smsCheckOn() ? { check: 'sms' } : {}) });
    if (req.method === 'POST') {
      const device = deviceOf(req), response = await checkout(req, context?.ip, device);
      if (smsCheckOn()) response.headers.set('set-cookie', deviceCookie(device));
      return response;
    }
    // The checkout page asks whether its WhatsApp message arrived. Only that browser knows the checkout's secret seed.
    if (req.method === 'GET' && url.searchParams.has('waiting')) {
      const seed = url.searchParams.get('waiting');
      if (!/^[a-f0-9]{24}$/.test(seed)) return json({ error: 'Invalid order' }, 400);
      const { placed, state } = await waitingState(seed);
      return placed ? receipt(placed, 200) : json({ state });
    }

    const user = await identity(req);
    if (!user) return unauthorized();
    if (req.method === 'GET') {
      const status = url.searchParams.get('status');
      if (status && !statuses.includes(status)) return json({ error: 'Invalid status' }, 400);
      return json({ orders: (await allOrders(status)).map(orderView) });
    }
    if (req.method !== 'PATCH') return isAdmin(user) ? json({ error: 'Method not allowed' }, 405) : forbidden();

    let body;
    try { body = await readJSON(req, 8192); } catch (error) { return invalidBody(error); }
    const orderId = typeof body.id === 'number' && Number.isSafeInteger(body.id) ? String(body.id) : body.id;
    // Any staff member can check a WhatsApp message. Everything else on an order is for admins.
    if (body.action === 'verify') {
      if (!validOrderId(orderId) || typeof body.verified !== 'boolean') return json({ error: 'Choose an order' }, 400);
      const result = await markPhoneVerified(orderId, body.verified, user);
      return result.error ? errorResponse(result) : json({ ok: true, order: orderView(result.order) });
    }
    if (!isAdmin(user)) return forbidden();
    if (body.action === 'return') {
      const input = returnRequest(body);
      if (!validOrderId(orderId) || !input) return json({ error: 'Choose the items and refund amount' }, 400);
      const result = await returnOrderItems(orderId, input, user);
      return result.error ? errorResponse(result) : json({ ok: true, order: orderView(result.order) });
    }
    if (!validOrderId(orderId) || !statuses.includes(body.status) || !statuses.includes(body.expected)) {
      return json({ error: 'Order ID and valid statuses are required' }, 400);
    }
    const catalog = await getCatalog();
    const products = catalog?.products || [];
    const eligible = new Set(products.filter(p => body.status === 'confirmed' || (!p.hidden && p.stock !== false)).map(p => p.id));
    const result = await changeOrderStatus(orderId, body.status, body.expected, eligible);
    return result.error ? errorResponse(result) : json({ ok: true, order: orderView(result.order) });
  } catch {
    return json({ error: 'Orders are temporarily unavailable. Please try again.' }, 503);
  }
};

export const config = { path: '/api/orders' };
