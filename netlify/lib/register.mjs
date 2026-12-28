import {
  change, commerce, reserved, availability, moveStock, variantKey, variantRows, optionName, codesOf, codeTaken, MAX_STOCK
} from './commerce.mjs';
import { isAdmin } from './accounts.mjs';
import { makeReturn, returnedUnits, refunded } from './returns.mjs';
import Sales from '../../sales.js';

const fail = (error, status = 400, fields = {}) => ({ error, status, ...fields });
const calendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Beirut', year: 'numeric', month: '2-digit', day: '2-digit'
});
export function beirutDay(at = new Date()) {
  const parts = Object.fromEntries(calendar.formatToParts(at).map(({ type, value }) => [type, value]));
  return [parts.year, parts.month, parts.day].join('-');
}
const newest = (a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id);
const ownDraft = (state, actor) => state.posDrafts?.[actor.staffId] || null;
const receiptNumber = (id, day) => 'POS-' + day.replaceAll('-', '').slice(2) + '-' + id.replaceAll('-', '').slice(0, 12).toUpperCase();

function registerProducts(state, catalog, actor) {
  const holds = reserved(state);
  return (catalog?.products || []).map((product) => {
    const stock = state.inventory[product.id];
    return {
      id: product.id, name: product.en, nameAr: product.ar, img: product.thumb || product.img || '',
      unitCents: stock?.storePriceCents ?? Sales.toCents(product.price), barcode: stock?.barcode || '',
      serial: stock?.serial || '', qrCode: stock?.qrCode || '', quantity: stock?.quantity ?? null,
      available: availability(state, product.id, holds),
      variants: stock?.variants ? variantRows(state, product, holds, catalog.colors).filter(row => row.listed || row.quantity > 0)
        .map(row => ({ ...row, option: optionName(row), code: stock.variantCodes?.[row.key] || '' })) : null, ...(isAdmin(actor) ? {
        websitePriceCents: Sales.toCents(product.price), storePriceCents: stock?.storePriceCents ?? null,
        costCents: stock?.costCents ?? null
      } : {})
    };
  });
}

/** Paid sales, less any refunds given in the same period. */
function sum(sales, returns = []) {
  const refundCents = refunded(returns);
  return {
    count: sales.length, cents: sales.reduce((total, sale) => total + sale.totalCents, 0) - refundCents,
    ...(refundCents ? { refundCents } : {})
  };
}
const returnsOf = (state, id) => Object.values(state.posReturns || {}).filter(entry => entry.saleId === id)
  .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
function operatorSummary(state, actor, day) {
  const sales = Object.values(state.posSales || {}).filter(sale => sale.staffId === actor.staffId && sale.day.startsWith(day.slice(0, 7)));
  return { today: sum(sales.filter(sale => sale.day === day)), month: sum(sales), day };
}
/** The pound rate the checkout uses. Admins also see who changed it before. */
const rateView = (state, admin) => {
  if (!state.exchange) return null;
  const { lbpPerUsd, updatedAt, by, history } = state.exchange;
  return { lbpPerUsd, updatedAt, by, ...(admin ? { history } : {}) };
};
export async function registerSummary(actor) {
  const state = await commerce();
  return { summary: operatorSummary(state, actor, beirutDay()), rate: rateView(state, isAdmin(actor)) };
}
export async function setExchangeRate(actor, lbpPerUsd, now = new Date()) {
  return change((state) => {
    if (state.exchange?.lbpPerUsd === lbpPerUsd) return { result: { rate: rateView(state, true) } };
    const entry = { lbpPerUsd, updatedAt: now.toISOString(), by: actor.username };
    state.exchange = { ...entry, history: [entry, ...(state.exchange?.history || [])].slice(0, 10) };
    return { value: state, result: { rate: rateView(state, true) } };
  });
}
export async function registerData(actor, catalog) {
  const state = await commerce();
  return {
    actor, products: registerProducts(state, catalog, actor), draft: ownDraft(state, actor),
    summary: operatorSummary(state, actor, beirutDay()), rate: rateView(state, isAdmin(actor))
  };
}

export function receiptAttendant(sale) {
  return sale.actorRole === 'employee' && sale.cashier ? sale.cashier : 'Sama Lingerie';
}

export function visibleSale(sale, isAdmin = false) {
  const { staffId, actorRole, returns = [], review, ...details } = sale;
  const returned = returnedUnits(returns);
  return {
    ...details, attendant: receiptAttendant(sale), lines: sale.lines.map(({ costCents, ...line }, index) =>
      ({ ...line, returned: returned.get(index) || 0, ...(isAdmin ? { costCents } : {}) })),
    returns: returns.map(({ staffId, saleId, ...entry }) => entry), refundCents: refunded(returns),
    ...(isAdmin && review ? { review } : {})
  };
}

function quote(items, products) {
  const byId = new Map(products.map(product => [product.id, product]));
  const lines = [];
  let subtotalCents = 0, discountCents = 0;
  for (const item of items) {
    const product = byId.get(item.id);
    if (!product) return fail('An item was removed from the catalog. Remove it from the draft before cashing in.', 409, { id: item.id });
    const row = product.variants?.find(option => option.key === variantKey(item));
    if (product.variants && !row) return fail('Choose the size and color of ' + product.name + ' again.', 409, { id: item.id });
    const gross = product.unitCents * item.qty;
    const discount = Math.round(gross * item.discount / 10000);
    subtotalCents += gross;
    discountCents += discount;
    lines.push({
      id: item.id, name: product.name, nameAr: product.nameAr, img: product.img,
      ...(row ? { size: row.size, color: row.color, option: row.option } : {}),
      qty: item.qty, unitCents: product.unitCents, discount: item.discount, discountCents: discount,
      totalCents: gross - discount, costCents: product.costCents ?? null
    });
  }
  if (!Sales.isCents(subtotalCents)) return fail('This sale exceeds the supported amount.');
  return { lines, subtotalCents, discountCents, totalCents: subtotalCents - discountCents };
}

export async function saveDraft(actor, catalog, input) {
  return change((state) => {
    const current = ownDraft(state, actor);
    if (current?.id === input.id && current.version === input.version + 1 &&
        current.items.length === input.items.length && current.items.every((item, i) =>
          item.id === input.items[i].id && item.qty === input.items[i].qty && item.discount === input.items[i].discount &&
          variantKey(item) === variantKey(input.items[i]))) {
      return { result: { draft: current } };
    }
    if ((current && (current.id !== input.id || current.version !== input.version)) || (!current && input.version !== 0) ||
        Object.hasOwn(state.posSales || {}, input.id)) {
      return { result: fail('This draft changed on another device. Reload it to continue.', 409, { code: 'draft' }) };
    }
    if (!actor.canDiscount && input.items.some(item => item.discount > 0)) {
      return { result: fail('An admin must enable discounts for this account.', 403) };
    }
    // Keep only submitted quantities, discount rates and acknowledged selling prices in a draft.
    const products = registerProducts(state, catalog, actor);
    const byId = new Map(products.map(product => [product.id, product]));
    const items = input.items.map(item => ({
      id: item.id, ...(item.size || item.color ? { size: item.size || '', color: item.color || '' } : {}),
      qty: item.qty, discount: item.discount, unitCents: byId.get(item.id)?.unitCents ?? item.unitCents
    }));
    const next = { id: input.id, version: input.version + 1, items, updatedAt: new Date().toISOString(), cashier: actor.username };
    state.posDrafts ||= {};
    state.posDrafts[actor.staffId] = next;
    return { value: state, result: { draft: next } };
  });
}

export async function cashIn(actor, catalog, input, now = new Date()) {
  const day = beirutDay(now);
  return change((state) => {
    const existing = state.posSales?.[input.id];
    if (existing) {
      if (existing.staffId !== actor.staffId || (!isAdmin(actor) && existing.day !== day)) return { result: fail('Invoice not found.', 404) };
      return { result: { sale: visibleSale({ ...existing, returns: returnsOf(state, existing.id) }, isAdmin(actor)), summary: operatorSummary(state, actor, day) } };
    }
    const draft = ownDraft(state, actor);
    if (!draft || draft.id !== input.id || draft.version !== input.version) {
      return { result: fail('This draft changed. Reload it before cashing in.', 409, { code: 'draft' }) };
    }
    if (!draft.items.length) return { result: fail('Add at least one item to the sale.') };
    if (!actor.canDiscount && draft.items.some(item => item.discount > 0)) {
      return { result: fail('Discount permission is no longer enabled. Remove the discounts to continue.', 403) };
    }
    const products = registerProducts(state, catalog, { ...actor, role: 'admin' });
    const priced = quote(draft.items, products);
    if (priced.error) return { result: priced };
    const holds = reserved(state);
    for (const line of priced.lines) {
      const available = availability(state, line.id, holds, variantKey(line));
      const label = line.name + (line.option ? ' (' + line.option + ')' : '');
      if (available === null || line.qty > available) return { result: fail(
        available === null ? `Set the starting stock for ${label} first.` : `Only ${available} unit(s) of ${label} are available.`,
        409, { code: 'stock', id: line.id, available }
      ) };
    }
    // Several sizes of one product must also fit what online orders have not reserved.
    for (const id of new Set(priced.lines.map(line => line.id))) {
      const units = priced.lines.reduce((total, line) => total + (line.id === id ? line.qty : 0), 0);
      const available = availability(state, id, holds);
      if (units > available) return { result: fail(`Only ${available} unit(s) of ${priced.lines.find(line => line.id === id).name} are available.`,
        409, { code: 'stock', id, available }) };
    }
    if (priced.lines.some((line, index) => line.unitCents !== draft.items[index].unitCents) ||
        priced.totalCents !== input.expectedCents) {
      return { result: fail('The price changed. Refresh the draft and review its total before cashing in.', 409, { code: 'price' }) };
    }
    // Pounds are valued at the rate the cashier saw. A rate changed since then must be reviewed first.
    const rate = state.exchange?.lbpPerUsd ?? null;
    const cashLbp = input.cashLbp || 0;
    const changeInLbp = input.changeIn === 'lbp';
    if (cashLbp || changeInLbp) {
      if (!rate) return { result: fail('An admin must set the exchange rate before Lebanese pounds can be used.', 409, { code: 'rate', rate: null }) };
      if (input.rate !== rate) {
        return { result: fail('The exchange rate changed. Review the amounts, then cash in again.', 409, { code: 'rate', rate: rateView(state, isAdmin(actor)) }) };
      }
    }
    const paidCents = input.cashCents + (cashLbp ? Sales.lbpValue(cashLbp, rate) : 0);
    if (paidCents < priced.totalCents) return { result: fail('Cash received is below the total.') };
    const changeCents = paidCents - priced.totalCents;

    // One conditional write records the invoice, clears the draft, and deducts stock.
    for (const line of priced.lines) moveStock(state.inventory[line.id], line, -line.qty);
    const sale = {
      id: draft.id, ref: receiptNumber(draft.id, day), createdAt: now.toISOString(), day,
      staffId: actor.staffId, cashier: actor.username, actorRole: actor.role, ...priced,
      cashCents: input.cashCents, changeCents, ...(rate ? { rate } : {}), ...(cashLbp ? { cashLbp } : {}),
      ...(changeInLbp ? { changeIn: 'lbp', changeLbp: Sales.lbpChange(changeCents, rate) } : {})
    };
    state.posSales ||= {};
    state.posSales[sale.id] = sale;
    delete state.posDrafts[actor.staffId];
    return { value: state, result: { sale: visibleSale(sale, isAdmin(actor)), summary: operatorSummary(state, actor, day) } };
  });
}

/**
 * Record a sale the register already completed without internet. The customer has paid and left, so it is
 * recorded as it happened; anything the store would normally have refused is listed in `review` for an admin.
 */
export async function recordOffline(actor, catalog, input, now = new Date()) {
  const soldAt = new Date(input.soldAt);
  const day = beirutDay(soldAt);
  return change((state) => {
    const answer = (sale) => ({
      sale: visibleSale({ ...sale, returns: returnsOf(state, sale.id) }, isAdmin(actor)), summary: operatorSummary(state, actor, beirutDay(now))
    });
    const existing = state.posSales?.[input.id];
    if (existing) return { result: existing.staffId === actor.staffId ? answer(existing) : fail('Invoice not found.', 404) };

    const products = new Map(registerProducts(state, catalog, { ...actor, role: 'admin' }).map(product => [product.id, product]));
    const review = [];
    let subtotalCents = 0, discountCents = 0;
    const lines = input.items.map((item) => {
      const product = products.get(item.id);
      const row = product?.variants?.find(option => option.key === variantKey(item));
      const name = product?.name || item.name;
      const label = name + (row ? ' (' + row.option + ')' : '');
      const gross = item.unitCents * item.qty, discount = Math.round(gross * item.discount / 10000);
      subtotalCents += gross; discountCents += discount;
      if (!product) review.push(label + ' is no longer in the catalog.');
      else if (product.unitCents !== item.unitCents) {
        review.push(`${label} was sold at ${Sales.money(item.unitCents)}; the price is now ${Sales.money(product.unitCents)}.`);
      }
      return {
        id: item.id, name, nameAr: product?.nameAr || item.name, img: product?.img || '',
        ...(row ? { size: row.size, color: row.color, option: row.option } : item.size || item.color ? { size: item.size || '', color: item.color || '' } : {}),
        qty: item.qty, unitCents: item.unitCents, discount: item.discount, discountCents: discount,
        totalCents: gross - discount, costCents: product?.costCents ?? null
      };
    });
    const totalCents = subtotalCents - discountCents;
    if (!Sales.isCents(subtotalCents) || totalCents !== input.expectedCents) return { result: fail('The sale total does not match its items.') };
    const cashLbp = input.cashLbp || 0, changeInLbp = input.changeIn === 'lbp';
    const rate = input.rate ?? null;
    if ((cashLbp || changeInLbp) && !rate) return { result: fail('The exchange rate is missing from this sale.') };
    const paidCents = input.cashCents + (cashLbp ? Sales.lbpValue(cashLbp, rate) : 0);
    if (paidCents < totalCents) return { result: fail('Cash received is below the total.') };
    const changeCents = paidCents - totalCents;
    if (discountCents && !actor.canDiscount) review.push('A discount was given without discount permission.');
    if (rate && ![state.exchange, ...(state.exchange?.history || [])].some(entry => entry?.lbpPerUsd === rate)) {
      review.push(`The exchange rate used (${Sales.lbp(rate)}) was never set by an admin.`);
    }

    // Stock never goes below zero. Units beyond the count are reported, because the count or an online order needs fixing.
    for (const line of lines) {
      const record = state.inventory[line.id];
      const have = record?.quantity == null ? 0 : record.variants ? Math.min(record.quantity, record.variants[variantKey(line)] || 0) : record.quantity;
      const units = Math.max(0, Math.min(line.qty, have));
      if (units) moveStock(record, line, -units);
      if (units < line.qty) review.push(`${line.qty - units} more sold than counted: ${line.name}${line.option ? ' (' + line.option + ')' : ''}.`);
    }
    const sale = {
      id: input.id, ref: receiptNumber(input.id, day), createdAt: soldAt.toISOString(), syncedAt: now.toISOString(), day, offline: true,
      staffId: actor.staffId, cashier: actor.username, actorRole: actor.role, lines, subtotalCents, discountCents, totalCents,
      cashCents: input.cashCents, changeCents, ...(rate ? { rate } : {}), ...(cashLbp ? { cashLbp } : {}),
      ...(changeInLbp ? { changeIn: 'lbp', changeLbp: Sales.lbpChange(changeCents, rate) } : {}), ...(review.length ? { review } : {})
    };
    state.posSales ||= {};
    state.posSales[sale.id] = sale;
    if (ownDraft(state, actor)?.id === input.id) delete state.posDrafts[actor.staffId];
    return { value: state, result: answer(sale) };
  });
}

export async function updateRegisterProduct(actor, catalog, input) {
  const product = (catalog?.products || []).find(item => item.id === input.id);
  if (!product) return fail('Product not found.', 404);
  return change((state) => {
    const record = state.inventory[input.id] || { quantity: null, barcode: '' };
    const operations = record.operations || [];
    const view = () => registerProducts(state, { products: [product], colors: catalog.colors }, actor)[0];
    if (operations.includes(input.requestId)) return { result: { product: view() } };
    const changes = input.changes || {};
    const { storePriceCents, costCents, barcode, serial, qrCode } = changes;
    // One code for each size and color lets a scan add the exact piece.
    let variantCodes;
    if (changes.variantCodes) {
      if (!record.variants) return { result: fail('Count this product by size and color before giving each size a code.', 409) };
      const known = new Set(variantRows(state, product, new Map()).map(row => row.key));
      if (Object.keys(changes.variantCodes).some(key => !known.has(key))) {
        return { result: fail('A size or color changed. Close this item and open it again.', 409) };
      }
      variantCodes = Object.fromEntries(Object.entries({ ...record.variantCodes, ...changes.variantCodes })
        .filter(([key, code]) => code && known.has(key)));
    }
    const aliases = [barcode, serial, qrCode, ...Object.values(changes.variantCodes || {})].filter(Boolean);
    if (aliases.some(code => /^sama:/i.test(code) || codeTaken(state, product.id, code))) {
      return { result: fail('A code is already assigned or reserved for a Sama label.', 409) };
    }
    if (input.add !== undefined && record.variants) return { result: fail('This product is counted by size and color. Add units to a size instead.', 409) };
    const quantity = input.add === undefined ? record.quantity : (record.quantity ?? 0) + input.add;
    if (quantity > MAX_STOCK) return { result: fail('Stock exceeds the supported limit.') };
    const next = { ...record, quantity, operations: [...operations.slice(-49), input.requestId] };
    for (const [key, value] of Object.entries({ storePriceCents, costCents, barcode, serial, qrCode, variantCodes })) {
      if (value !== undefined) next[key] = value;
    }
    const own = codesOf(next).map(Sales.scanKey);
    if (new Set(own).size !== own.length) return { result: fail('Two codes on this item are the same. Each code must be different.', 409) };
    state.inventory[product.id] = next;
    return { value: state, result: { product: view() } };
  });
}

export async function getSale(id) {
  const state = await commerce();
  const sale = state.posSales?.[id];
  return sale ? { ...sale, returns: returnsOf(state, id) } : null;
}
export async function returnSale(actor, id, input, now = new Date()) {
  return change((state) => {
    const sale = state.posSales?.[id];
    if (!sale) return { result: fail('Invoice not found.', 404) };
    const previous = returnsOf(state, id);
    const view = () => ({ sale: visibleSale({ ...sale, returns: returnsOf(state, id) }, isAdmin(actor)) });
    if (previous.some(entry => entry.id === input.requestId)) return { result: view() };
    if (Object.hasOwn(state.posReturns || {}, input.requestId)) return { result: fail('Start this return again.', 409) };
    const made = makeReturn(state, sale.lines, previous, input, actor, now);
    if (made.error) return { result: made };
    state.posReturns ||= {};
    state.posReturns[made.record.id] = { ...made.record, saleId: id, saleRef: sale.ref, day: beirutDay(now) };
    return { value: state, result: view() };
  });
}
export function mayViewSale(sale, actor, day = beirutDay()) {
  return !!sale && (isAdmin(actor) || (sale.staffId === actor.staffId && sale.day === day));
}
function bestSeller(sales, returns = []) {
  const stock = new Map();
  for (const sale of sales) for (const line of sale.lines) {
    const item = stock.get(line.id) || { id: line.id, name: line.name, qty: 0, cents: 0 };
    item.qty += line.qty; item.cents += line.totalCents;
    stock.set(line.id, item);
  }
  for (const entry of returns) for (const line of entry.lines) {
    const item = stock.get(line.id);
    if (item) { item.qty -= line.qty; item.cents -= line.valueCents; }
  }
  return [...stock.values()].filter(item => item.qty > 0).sort((a, b) => b.qty - a.qty || b.cents - a.cents || a.name.localeCompare(b.name))[0] || null;
}
export async function registerHistory(actor, query) {
  const state = await commerce();
  const today = beirutDay();
  const admin = isAdmin(actor);
  const all = Object.values(state.posSales || {});
  const refunds = Object.values(state.posReturns || {});
  const refundsIn = (period) => admin ? refunds.filter(entry => entry.day.startsWith(period)) : [];
  const refundedBySale = new Map();
  for (const entry of refunds) refundedBySale.set(entry.saleId, (refundedBySale.get(entry.saleId) || 0) + entry.refundCents);
  const returnedSales = new Set(refunds.map(entry => entry.saleId));
  const visible = admin ? all : all.filter(sale => sale.staffId === actor.staffId && sale.day === today);
  const selected = visible.filter(sale => sale.day.startsWith(admin ? query.period : today)).sort(newest);
  // List summaries stay small. Opening an invoice fetches its immutable line details.
  const invoices = selected.slice((query.page - 1) * 30, query.page * 30).map(sale => ({
    id: sale.id, ref: sale.ref, createdAt: sale.createdAt, cashier: sale.cashier,
    units: sale.lines.reduce((total, line) => total + line.qty, 0), totalCents: sale.totalCents,
    discountCents: sale.discountCents, ...(sale.offline ? { offline: true, ...(admin && sale.review ? { review: sale.review } : {}) } : {}),
    ...(returnedSales.has(sale.id) ? { returned: true, refundCents: refundedBySale.get(sale.id) } : {})
  }));
  // Notes and pounds that stayed in the drawer: what customers handed over, less the change given back.
  const taken = selected.reduce((drawer, sale) => ({
    usdCents: drawer.usdCents + sale.cashCents - (sale.changeIn === 'lbp' ? 0 : sale.changeCents),
    lbp: drawer.lbp + (sale.cashLbp || 0) - (sale.changeLbp || 0)
  }), { usdCents: 0, lbp: 0 });
  const result = { invoices, count: selected.length, ...(admin ? { taken } : {}), total: sum(selected, refundsIn(query.period)), summary: operatorSummary(state, actor, today) };
  if (admin) {
    const year = query.period.slice(0, 4);
    const yearly = all.filter(sale => sale.day.startsWith(year));
    result.report = {
      today: sum(all.filter(sale => sale.day === today), refundsIn(today)), year: sum(yearly, refundsIn(year)),
      best: bestSeller(all.filter(sale => sale.day.startsWith(query.month)), refundsIn(query.month)),
      months: Array.from({ length: 12 }, (_, index) => {
        const month = year + '-' + String(index + 1).padStart(2, '0');
        const sales = yearly.filter(sale => sale.day.startsWith(month));
        return { month, ...sum(sales, refundsIn(month)), best: bestSeller(sales, refundsIn(month)) };
      }),
      drafts: Object.values(state.posDrafts || {}).filter(draft => draft.items.length)
        .map(draft => ({ cashier: draft.cashier, units: draft.items.reduce((n, item) => n + item.qty, 0), updatedAt: draft.updatedAt }))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    };
  }
  return result;
}

export async function registerAlerts() {
  const state = await commerce();
  return Object.values(state.posSales || {}).filter(sale => sale.actorRole === 'employee' && sale.discountCents > 0)
    .sort(newest).slice(0, 30).map(({ id, ref, cashier, discountCents, createdAt }) => ({ id, ref, cashier, discountCents, createdAt }));
}
