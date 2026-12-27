import { getSetting, transact, getLegacyOrder, listOrders } from './db.mjs';
import { makeReturn } from './returns.mjs';
import Sales from '../../sales.js';

const STATE = 'commerce-v1';
const empty = () => ({ inventory: {}, orders: {} });
export const MAX_STOCK = 1000000;
const error = (message, status, extras = {}) => ({ error: message, status, ...extras });

export async function commerce() { return (await getSetting(STATE)) || empty(); }
export function change(operation, movement) {
  return transact(STATE, current => {
    const state = current || empty();
    const before = movement ? structuredClone(state.inventory) : null;
    const result = operation(state);
    if (movement && result.value) {
      const events = [];
      for (const id of new Set([...Object.keys(before), ...Object.keys(state.inventory)])) {
        const a = before[id], b = state.inventory[id];
        const variants = [];
        for (const key of new Set([...Object.keys(a?.variants || {}), ...Object.keys(b?.variants || {})])) {
          const from = a?.variants?.[key] ?? null, to = b?.variants?.[key] ?? null;
          if (from !== to) variants.push({ key, from, to });
        }
        if ((a?.quantity ?? null) !== (b?.quantity ?? null) || variants.length) {
          events.push({ id, before: a?.quantity ?? null, after: b?.quantity ?? null, variants, ...movement, at: new Date().toISOString() });
        }
      }
      if (events.length) (state.stockMovements ||= []).push(...events);
    }
    return result;
  });
}

/** Stock key of one size and color. Color ids cannot contain "|", so the last one separates them. */
export const variantKey = ({ size, color }) => (size || '') + '|' + (color || '');
const heldKey = (id, key) => id + '\n' + key;

function totals(lines) {
  const result = new Map();
  for (const line of lines) result.set(line.id, (result.get(line.id) || 0) + line.qty);
  return result;
}

const linesOf = (order) => Array.isArray(order.items) ? order.items : order.items.lines;

export function reserved(state, except) {
  const holds = new Map();
  for (const order of Object.values(state.orders)) {
    if (order.status !== 'new' || order.id === except) continue;
    for (const line of linesOf(order)) {
      for (const key of [line.id, heldKey(line.id, variantKey(line))]) holds.set(key, (holds.get(key) || 0) + line.qty);
    }
  }
  return holds;
}

/** Units left to sell: for the whole product, or for one size and color when `key` is given and they are counted. */
export function availability(state, id, holds, key) {
  const record = state.inventory[id];
  if (record?.quantity == null) return null;
  const whole = Math.max(0, record.quantity - (holds.get(id) || 0));
  if (key === undefined || !record.variants) return whole;
  return Math.min(whole, Math.max(0, (record.variants[key] || 0) - (holds.get(heldKey(id, key)) || 0)));
}

/** Change the stock of one line. `quantity` always stays the sum of the counted sizes and colors. */
export function moveStock(record, line, delta) {
  record.quantity += delta;
  if (record.variants) {
    const key = variantKey(line);
    record.variants[key] = (record.variants[key] || 0) + delta;
  }
}
/** Put returned units back. Returns false when stock is not counted or the size of an older sale is unknown. */
export function restock(state, line, qty) {
  const record = state.inventory[line.id];
  if (record?.quantity == null) return false;
  if (record.variants && !Object.hasOwn(record.variants, variantKey(line)) && !line.size && !line.color) return false;
  moveStock(record, line, qty);
  return true;
}
function lineTotals(lines) {
  const result = new Map();
  for (const line of lines) {
    const key = variantKey(line);
    const row = result.get(heldKey(line.id, key));
    if (row) row.qty += line.qty;
    else result.set(heldKey(line.id, key), { id: line.id, size: line.size || '', color: line.color || '', key, qty: line.qty });
  }
  return [...result.values()];
}

function stockConflict(state, order, creditOwnReservation = false) {
  const holds = reserved(state, creditOwnReservation ? order.id : undefined);
  for (const [id, qty] of totals(linesOf(order))) {
    const available = availability(state, id, holds);
    if (available !== null && qty > available) {
      return error('Insufficient stock', 409, { code: 'stock', id, available });
    }
  }
  for (const { id, key, size, color, qty } of lineTotals(linesOf(order))) {
    if (!state.inventory[id]?.variants) continue;
    const available = availability(state, id, holds, key);
    if (qty > available) return error('Insufficient stock for size ' + (size || '-'), 409, { code: 'stock', id, size, color, available });
  }
  return null;
}

export async function publicAvailability() {
  return (await publicStock()).available;
}

/** Product totals plus, where sizes and colors are counted, the units left of each. */
export async function publicStock() {
  const state = await commerce();
  const holds = reserved(state);
  const available = {}, variants = {};
  for (const [id, record] of Object.entries(state.inventory)) {
    const left = availability(state, id, holds);
    if (left === null) continue;
    available[id] = left;
    if (record.variants) variants[id] = Object.fromEntries(Object.keys(record.variants).map(key => [key, availability(state, id, holds, key)]));
  }
  return { available, variants };
}

export const MAX_VARIANTS = 400;
/** Every size and color of a product, followed by counted ones that are no longer offered. */
export function variantRows(state, product, holds, colors = {}) {
  const record = state.inventory[product.id];
  const sizes = product.sizes?.length ? product.sizes : [''];
  const shades = product.colors?.length ? product.colors : [''];
  const listed = new Map(sizes.flatMap(size => shades.map(color => [variantKey({ size, color }), { size, color }])));
  const rows = [...listed].map(([key, option]) => ({ key, ...option, listed: true }));
  for (const [key, quantity] of Object.entries(record?.variants || {})) {
    if (listed.has(key) || !quantity) continue;
    const cut = key.lastIndexOf('|');
    rows.push({ key, size: key.slice(0, cut), color: key.slice(cut + 1), listed: false });
  }
  return rows.map(row => ({
    ...row, colorName: colors[row.color]?.en || row.color,
    quantity: record?.variants ? record.variants[row.key] || 0 : null,
    available: record?.variants ? availability(state, product.id, holds, row.key) : null
  }));
}
export const optionName = ({ size, colorName }) => [size, colorName].filter(Boolean).join(' / ');

export const LOW_STOCK = { product: 3, variant: 1 };
export const lowStockLevels = (state) => ({ ...LOW_STOCK, ...state.lowStock });

export async function inventoryFor(products, includeBarcodes, colors) {
  const state = await commerce();
  const holds = reserved(state);
  const levels = lowStockLevels(state);
  return products.map((product) => {
    const { id, en, ar, hidden, stock } = product;
    const record = state.inventory[id];
    const rows = variantRows(state, product, holds, colors);
    const lowAt = record?.lowAt ?? null;
    const available = availability(state, id, holds);
    const counted = record?.variants ? rows.filter(row => row.listed) : null;
    const level = lowAt ?? (counted ? levels.variant : levels.product);
    // Hidden, paused and uncounted products never raise an alert.
    const low = available === null || hidden || stock === false ? [] : counted
      ? counted.filter(row => row.available <= level).map(row => ({ option: optionName(row), available: row.available }))
      : available <= level ? [{ option: '', available }] : [];
    return {
      low, lowAt, byVariant: !!record?.variants, optionCount: rows.length,
      ...(record?.variants || rows.length > 1 && rows.length <= MAX_VARIANTS ? { variants: rows } : {}),
      id, en, ar, hidden: !!hidden, forSale: stock !== false,
      quantity: record?.quantity ?? null, available,
      reserved: holds.get(id) || 0, ...(includeBarcodes ? { barcode: record?.barcode || '' } : {})
    };
  });
}

export async function initializeNewProducts(ids) {
  if (!ids.length) return;
  return change((state) => {
    for (const id of ids) if (!Object.hasOwn(state.inventory, id)) state.inventory[id] = { quantity: 0, barcode: '' };
    return { value: state };
  }, { type:'initial count', by:'System' });
}

/** Count a product by size and color. `add` adds units; `counts` replaces them if stock still matches `expected`. */
export async function adjustVariants(product, { counts, add, expected, single }, requestId, actor) {
  return change((state) => {
    const record = state.inventory[product.id] || { quantity: null, barcode: '' };
    const operations = record.operations || [];
    if (operations.includes(requestId)) return { result: { ok: true } };
    const next = { ...record, operations: [...operations.slice(-49), requestId] };
    if (single) delete next.variants;
    else {
      if (add && !record.variants) return { result: error('Count each size and color first.', 409) };
      const known = new Set([...variantRows(state, product, new Map()).map(row => row.key), ...Object.keys(record.variants || {})]);
      const changes = counts || add;
      if (Object.keys(changes).some(key => !known.has(key))) {
        return { result: error('A size or color changed. Save the product, then open its stock again.', 409) };
      }
      if (counts && expected !== record.quantity) {
        return { result: error('Stock changed while you were counting. Check the numbers and save again.', 409, { code: 'changed' }) };
      }
      next.variants = { ...record.variants };
      for (const [key, value] of Object.entries(changes)) next.variants[key] = add ? (next.variants[key] || 0) + value : value;
      next.quantity = Object.values(next.variants).reduce((total, value) => total + value, 0);
      if (next.quantity > MAX_STOCK) return { result: error('Stock quantity exceeds the supported limit', 400) };
    }
    state.inventory[product.id] = next;
    return { value: state, result: { ok: true } };
  }, { type:'variant adjustment', by:actor?.username || 'Staff', reference:requestId });
}

export async function setLowStock({ id, lowAt, levels }) {
  return change((state) => {
    if (levels) state.lowStock = levels;
    else {
      const record = { ...(state.inventory[id] || { quantity: null, barcode: '' }) };
      if (lowAt === null) delete record.lowAt; else record.lowAt = lowAt;
      state.inventory[id] = record;
    }
    return { value: state, result: { ok: true } };
  });
}

/** Every code a scan can match: the product's barcode, serial and linked QR, and one code for each size and color. */
export const codesOf = (record) => [record.barcode, record.serial, record.qrCode, ...Object.values(record.variantCodes || {})].filter(Boolean);
/** Whether another product already answers to this code. */
export const codeTaken = (state, id, code) => Object.entries(state.inventory).some(([key, other]) =>
  key !== id && codesOf(other).some(used => Sales.scanKey(used) === Sales.scanKey(code)));

export async function adjustStock(id, delta, barcode, requestId, actor) {
  return change((state) => {
    const record = state.inventory[id] || { quantity: null, barcode: '' };
    const operations = record.operations || [];
    if (operations.includes(requestId)) return { result: { ok: true } };
    if (barcode && codeTaken(state, id, barcode)) {
      return { result: error('This barcode is already assigned to a product', 409) };
    }
    if (delta !== undefined && record.variants) return { result: error('This product is counted by size and color. Add units to a size instead.', 409) };
    const quantity = delta === undefined ? record.quantity : (record.quantity ?? 0) + delta;
    if (quantity > MAX_STOCK) return { result: error('Stock quantity exceeds the supported limit', 400) };
    state.inventory[id] = {
      ...record, quantity, barcode: barcode ?? record.barcode, operations: [...operations.slice(-49), requestId]
    };
    return { value: state, result: { ok: true } };
  }, { type:'stock adjustment', by:actor?.username || 'Staff', reference:requestId });
}

export async function managedOrder(id) {
  const state = await commerce();
  return Object.hasOwn(state.orders, id) ? state.orders[id] : null;
}

// Only the customer holding the randomly issued tracking code can view this minimal status.
export async function trackOrder(code) {
  const state = await commerce();
  const order = Object.values(state.orders).find(row => row.trackingCode === code);
  return order ? { ref: order.ref, status: order.status, updatedAt: order.updated_at } : null;
}

export async function placeOrder(order, { requireCountedStock = false } = {}) {
  return change((state) => {
    if (Object.hasOwn(state.orders, order.id)) return { result: { existing: state.orders[order.id] } };
    if (requireCountedStock) {
      for (const line of linesOf(order)) {
        if (!Number.isSafeInteger(state.inventory[line.id]?.quantity)) {
          return { result: error('Product stock must be counted before online sale', 409, { code: 'stock', id: line.id, available: 0 }) };
        }
      }
    }
    const conflict = stockConflict(state, order);
    if (conflict) return { result: conflict };
    state.orders[order.id] = order;
    return { value: state, result: { order } };
  });
}

export async function allOrders(status) {
  const [state, old] = await Promise.all([commerce(), listOrders({ limit: 300 })]);
  return [...Object.values(state.orders), ...old.filter((order) => !Object.hasOwn(state.orders, order.id))]
    .filter((order) => !status || order.status === status)
    .sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 300);
}

const allowed = {
  new: ['confirmed', 'cancelled'],
  confirmed: ['delivered', 'cancelled'],
  delivered: [],
  cancelled: ['new']
};

export async function changeOrderStatus(id, status, expected, eligible, actor) {
  const legacy = await getLegacyOrder(id);
  return change((state) => {
    const row = (Object.hasOwn(state.orders, id) ? state.orders[id] : legacy);
    if (!row) return { result: error('Order not found', 404) };
    if (row.status === status) return { result: { order: row } };
    if (expected !== row.status || !allowed[row.status]?.includes(status)) {
      return { result: error('Order status changed. Refresh the list and try again.', 409) };
    }
    const order = { ...row, status, updated_at: new Date().toISOString() };
    if (status === 'confirmed' || status === 'new') {
      for (const [item] of totals(linesOf(order))) {
        if (!eligible.has(item)) return { result: error('An item in this order is no longer available', 409) };
      }
      const conflict = stockConflict(state, order, true);
      if (conflict) return { result: conflict };
    }
    if (status === 'confirmed') {
      order.confirmed_at = order.updated_at;
      order.deducted = {};
      for (const line of linesOf(order)) {
        const record = state.inventory[line.id];
        if (record?.quantity == null) continue;
        moveStock(record, line, -line.qty);
        order.deducted[line.id] = (order.deducted[line.id] || 0) + line.qty;
      }
    }
    if (status === 'cancelled' && row.status === 'confirmed') {
      for (const line of linesOf(order)) {
        if (Object.hasOwn(order.deducted || {}, line.id)) moveStock(state.inventory[line.id], line, line.qty);
      }
      delete order.deducted;
    }
    state.orders[id] = order;
    return { value: state, result: { order } };
  }, { type:'order ' + status, by:actor?.username || 'Staff', reference:id });
}

export async function returnOrderItems(id, input, actor) {
  const legacy = await getLegacyOrder(id);
  return change((state) => {
    const row = Object.hasOwn(state.orders, id) ? state.orders[id] : legacy;
    if (!row) return { result: error('Order not found', 404) };
    const previous = row.returns || [];
    if (previous.some(entry => entry.id === input.requestId)) return { result: { order: row } };
    if (row.status !== 'delivered') return { result: error('Only delivered orders can be returned. Cancel the order instead.', 409) };
    const lines = linesOf(row).map(line => ({
      id: line.id, name: line.name_en || line.id, size: line.size, color: line.color, qty: line.qty,
      option: optionName({ size: line.size, colorName: line.color_en || line.color }),
      totalCents: Math.round(Number(line.price) * 100) * line.qty
    }));
    const made = makeReturn(state, lines, previous, input, actor);
    if (made.error) return { result: made };
    const { staffId, ...entry } = made.record;
    const order = { ...row, returns: [...previous, entry], updated_at: entry.createdAt };
    state.orders[id] = order;
    return { value: state, result: { order } };
  }, { type:'order return', by:actor.username, reference:id });
}
