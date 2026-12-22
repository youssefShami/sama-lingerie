import { getSetting, transact, getLegacyOrder, listOrders } from './db.mjs';

const STATE = 'commerce-v1';
const empty = () => ({ inventory: {}, orders: {} });
export const MAX_STOCK = 1000000;
const error = (message, status, extras = {}) => ({ error: message, status, ...extras });

export async function commerce() { return (await getSetting(STATE)) || empty(); }
export function change(operation) {
  return transact(STATE, (current) => operation(current || empty()));
}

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
    for (const [id, qty] of totals(linesOf(order))) holds.set(id, (holds.get(id) || 0) + qty);
  }
  return holds;
}

export function availability(state, id, holds) {
  const count = state.inventory[id]?.quantity;
  return count == null ? null : Math.max(0, count - (holds.get(id) || 0));
}

function stockConflict(state, order, creditOwnReservation = false) {
  const holds = reserved(state, creditOwnReservation ? order.id : undefined);
  for (const [id, qty] of totals(linesOf(order))) {
    const available = availability(state, id, holds);
    if (available !== null && qty > available) {
      return error('Insufficient stock', 409, { code: 'stock', id, available });
    }
  }
  return null;
}

export async function publicAvailability() {
  const state = await commerce();
  const holds = reserved(state);
  return Object.fromEntries(Object.keys(state.inventory).flatMap((id) => {
    const available = availability(state, id, holds);
    return available === null ? [] : [[id, available]];
  }));
}

export async function inventoryFor(products, includeBarcodes) {
  const state = await commerce();
  const holds = reserved(state);
  return products.map(({ id, en, ar, hidden, stock }) => {
    const record = state.inventory[id];
    return {
      id, en, ar, hidden: !!hidden, forSale: stock !== false,
      quantity: record?.quantity ?? null, available: availability(state, id, holds),
      reserved: holds.get(id) || 0, ...(includeBarcodes ? { barcode: record?.barcode || '' } : {})
    };
  });
}

export async function initializeNewProducts(ids) {
  if (!ids.length) return;
  return change((state) => {
    for (const id of ids) if (!Object.hasOwn(state.inventory, id)) state.inventory[id] = { quantity: 0, barcode: '' };
    return { value: state };
  });
}

export async function adjustStock(id, delta, barcode, requestId) {
  return change((state) => {
    const record = state.inventory[id] || { quantity: null, barcode: '' };
    const operations = record.operations || [];
    if (operations.includes(requestId)) return { result: { ok: true } };
    if (barcode && Object.entries(state.inventory).some(([key, other]) => key !== id && [other.barcode, other.serial, other.qrCode].includes(barcode))) {
      return { result: error('This barcode is already assigned to a product', 409) };
    }
    const quantity = delta === undefined ? record.quantity : (record.quantity ?? 0) + delta;
    if (quantity > MAX_STOCK) return { result: error('Stock quantity exceeds the supported limit', 400) };
    state.inventory[id] = {
      ...record, quantity, barcode: barcode ?? record.barcode, operations: [...operations.slice(-49), requestId]
    };
    return { value: state, result: { ok: true } };
  });
}

export async function managedOrder(id) {
  const state = await commerce();
  return Object.hasOwn(state.orders, id) ? state.orders[id] : null;
}

export async function placeOrder(order) {
  return change((state) => {
    if (Object.hasOwn(state.orders, order.id)) return { result: { existing: state.orders[order.id] } };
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

export async function changeOrderStatus(id, status, expected, eligible) {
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
      for (const [item, qty] of totals(linesOf(order))) {
        const record = state.inventory[item];
        if (record?.quantity == null) continue;
        record.quantity -= qty;
        order.deducted[item] = qty;
      }
    }
    if (status === 'cancelled' && row.status === 'confirmed') {
      for (const [item, qty] of Object.entries(order.deducted || {})) state.inventory[item].quantity += qty;
      delete order.deducted;
    }
    state.orders[id] = order;
    return { value: state, result: { order } };
  });
}
