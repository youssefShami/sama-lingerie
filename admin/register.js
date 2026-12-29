(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));
  const isAdmin = user => user?.role === 'admin' || user?.role === 'superadmin';
  const dollars = cents => (cents < 0 ? '-$' : '$') + (Math.abs(cents || 0) / 100).toFixed(2);
  const cents = value => Math.round(Number(value) * 100);
  const date = value => new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Beirut', dateStyle: 'medium', timeStyle: 'short'
  }).format(new Date(value));
  const beirutToday = () => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Beirut', year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(new Date()).map(({ type, value }) => [type, value]));
    return [parts.year, parts.month, parts.day].join('-');
  };
  const blank = () => ({ id: crypto.randomUUID(), version: 0, items: [] });
  const scriptBase = new URL('.', document.currentScript.src);
  const scanner = $('#registerScanner'), itemDialog = $('#registerItem'), invoiceDialog = $('#registerInvoice'), picker = $('#optionPicker');
  const scannerVideo = $('#registerVideo'), scannerFrame = $('#registerScannerFrame');
  const torch = $('#registerScannerTorch'), scannerLookup = $('#registerScannerLookup');
  const scanEngine = window.SamaScanEngine;
  const barcodeField = $('#registerCode'), cashField = $('#registerCash'), pay = $('#registerPay');
  const lbpField = $('#registerCashLbp'), rateDialog = $('#rateDialog'), rateForm = $('#rateForm'), money = window.SamaSales;
  const offline = window.SamaOffline;
  const downloads = new Map();
  const productById = new Map();

  let app, actor, activeView, summary, draft, rate = null;
  let generation = 0, dirty = false, saving = null, timer, paying = false, paymentAttempt = null;
  let stockAttempt, stockItemId, visibleInvoice, historyPage = 1, reportDay = '';
  let statsTimer, alertTimer, knownAlerts, badgeAlerts = 0, loading = false;
  let disconnected = false, syncing = null, retryTimer;
  let scanMode, scanVersion = 0, scanTimer, frameTimer, photoReading = null, lastProduct = null, lastOption = null, bindField = null;

  function setup(adapter) { app = adapter; }
  // The same product can be in a sale more than once, in different sizes and colors.
  const optionKey = line => (line.size || '') + '|' + (line.color || '');
  const lineKey = line => line.id + '|' + optionKey(line);
  const optionOf = (product, line) => product?.variants?.find(row => row.key === optionKey(line));
  const nameOf = (product, option) => product.name + (option ? ' (' + option.option + ')' : '');
  const unitsOf = id => (draft?.items || []).reduce((total, line) => total + (line.id === id ? line.qty : 0), 0);
  /** Most units one line may hold, given its own size and the other lines of the same product. */
  function lineLimit(product, line) {
    if (product?.available == null || (product.variants && !optionOf(product, line))) return 0;
    const whole = product.available - unitsOf(line.id) + line.qty;
    return Math.max(0, Math.min(9999, whole, optionOf(product, line)?.available ?? whole));
  }
  async function server(path = '', method = 'GET', body) {
    const response = await app.api('/api/register' + path, body === undefined ? { method, timeout: 15000 } : {
      timeout: 25000, method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
    });
    // A broken answer is treated as a server fault, so a payment stays ready to retry.
    const data = await response.json().catch(() => null);
    if (!data) throw Object.assign(new Error('The store server did not answer properly. Try again.'), { status: 502, offline: true });
    // A store server that is down is handled like no internet. Every sale has its own ID, so trying again is safe.
    if (!response.ok) throw Object.assign(new Error(data.error || 'Could not complete the request.'), { status: response.status, data, offline: response.status >= 500 });
    return data;
  }
  function notice(error, payment = false) {
    if (error.message === 'unauthorized') return;
    if (payment) {
      const box = $('#registerError');
      box.hidden = false;
      box.textContent = error.message;
    }
    const dialog = [...document.querySelectorAll('.register-dialog[open]')].at(-1);
    if (dialog) {
      let feedback = dialog.querySelector('[data-dialog-error]');
      if (!feedback) {
        feedback = document.createElement('p');
        feedback.dataset.dialogError = '';
        feedback.className = 'register-error';
        feedback.setAttribute('role', 'alert');
        dialog.append(feedback);
      }
      feedback.textContent = error.message;
    }
    app.toast(error.message, 'bad');
  }
  function installed() { return !!actor; }
  function reset(user) {
    clearTimeout(timer); clearInterval(retryTimer); clearInterval(statsTimer); clearInterval(alertTimer);
    generation++; actor = user; disconnected = false; syncing = null; summary = null; draft = null; dirty = false; saving = null; activeView = null; loading = false;
    paymentAttempt = null; paying = false; stockAttempt = null; knownAlerts = null; badgeAlerts = 0; reportDay = ''; historyPage = 1;
    $('#registerHistory').replaceChildren(); shownInvoices = '';
    productById.clear(); stopVideo(); setRate(null); scanResult('');
    for (const dialog of [linkDialog, rateDialog, picker, scanner, itemDialog, invoiceDialog, $('#registerLabelDialog')]) if (dialog.open) dialog.close();
    $('#discountBadge').hidden = true;
    $('#registerError').hidden = true;
    clearTender(); renderOffline();
    if (!user) return;
    statsTimer = setInterval(refreshVisible, 25000);
    retryTimer = setInterval(retrySync, RETRY_MS);
    if (isAdmin(user)) {
      pollAlerts();
      alertTimer = setInterval(pollAlerts, 60000);
    }
  }

  /* ---------------- selling without internet ---------------- */
  const RETRY_MS = 5000;
  const waiting = () => actor ? offline.sales(actor.staffId) : [];
  function setDisconnected(value) { disconnected = value; renderOffline(); }
  function renderOffline() {
    const mine = waiting(), others = actor ? offline.others(actor.staffId) : [];
    const stuck = mine.find(sale => sale.problem);
    const count = mine.length + (mine.length === 1 ? ' sale' : ' sales');
    const text = [
      disconnected ? (productById.size ? 'No connection to the store. You can keep selling: sales are saved on this device and sync by themselves when the connection is back.'
        : 'The checkout could not load. Trying again…') : '',
      mine.length ? count + ' waiting to sync.' + (stuck && !disconnected ? ' ' + stuck.problem : '') : '',
      ...others.map(({ cashier, count }) => `${count} offline ${count === 1 ? 'sale' : 'sales'} by ${cashier} on this device. ${cashier} must sign in to sync.`)
    ].filter(Boolean).join(' ');
    $('#registerOffline').hidden = !text;
    // Retries repeat every few seconds. Unchanged text is left alone, so screen readers do not repeat it.
    if ($('#registerOfflineText').textContent !== text) $('#registerOfflineText').textContent = text;
    $('#registerSync').hidden = !mine.length && !disconnected;
    $('#registerSync').textContent = mine.length ? 'Sync now' : 'Try again';
  }
  function saveStore() {
    if (actor && productById.size) offline.saveStore(actor.staffId, { products: [...productById.values()], rate, summary });
  }
  /** Send waiting sales in order. Each keeps its own ID, so sending one twice records it once. */
  function syncOffline() {
    syncing ||= (async () => {
      const { staffId } = actor, state = generation;
      let sent = 0;
      try {
        for (const { problem, ...sale } of waiting()) {
          if (state !== generation) return;
          try {
            const result = await server('', 'POST', { ...sale, staffId });
            offline.remove(staffId, sale.id); sent++;
            if (state === generation) { summary = result.summary; renderTotals(); }
          } catch (error) {
            if (error.offline || error.message === 'unauthorized' || error.status >= 500) throw error;
            offline.mark(staffId, sale.id, error.message);
          }
        }
      } finally {
        if (state === generation) {
          if (sent) { app.toast(sent + (sent === 1 ? ' offline sale synced.' : ' offline sales synced.'), 'ok'); app.refreshStock(); }
          renderOffline();
        }
      }
    })().finally(() => { syncing = null; });
    return syncing;
  }
  /** The customer has paid: keep the sale here. Throws, and changes nothing, if this device cannot save it. */
  function finishOffline(attempt) {
    const soldAt = new Date().toISOString();
    const { version, action, ...payment } = attempt;
    const items = draft.items.map(({ id, size, color, qty, discount, unitCents }) => ({
      id, ...(size || color ? { size: size || '', color: color || '' } : {}), qty, discount, unitCents, name: productById.get(id)?.name || id
    }));
    offline.add(actor.staffId, actor.username, { ...payment, action: 'offline', ...(rate ? { rate: payment.rate || rate.lbpPerUsd } : {}), items, soldAt });
    const lines = items.map(item => {
      const product = productById.get(item.id), gross = item.qty * item.unitCents, discountCents = Math.round(gross * item.discount / 10000);
      return { ...item, img: product?.img, option: optionOf(product, item)?.option, discountCents, totalCents: gross - discountCents };
    });
    const paid = attempt.cashCents + (attempt.cashLbp ? money.lbpValue(attempt.cashLbp, attempt.rate) : 0);
    const changeCents = paid - attempt.expectedCents;
    const sale = {
      id: draft.id, waiting: true, createdAt: soldAt, attendant: actor.username, lines, returns: [], refundCents: 0,
      ref: 'POS-' + beirutToday().replaceAll('-', '').slice(2) + '-' + draft.id.replaceAll('-', '').slice(0, 12).toUpperCase(),
      totalCents: attempt.expectedCents, cashCents: attempt.cashCents, cashLbp: attempt.cashLbp || 0, changeCents, rate: rate?.lbpPerUsd,
      changeIn: attempt.changeIn, changeLbp: attempt.changeIn === 'lbp' ? money.lbpChange(changeCents, attempt.rate) : 0
    };
    if (summary) for (const total of [summary.today, summary.month]) { total.count++; total.cents += sale.totalCents; }
    rememberPayment(null); takeStock(lines);
    draft = blank(); dirty = false; clearTender(); offline.saveDraft(actor.staffId, null); saveStore();
    markDraft(''); renderTotals(); setDisconnected(true);
    app.toast('Sale saved on this device. It will sync when the internet is back.', 'ok');
    showInvoice(sale);
  }
  function takeStock(lines) {
    lines.forEach(line => {
      const stock = productById.get(line.id);
      if (!stock) return;
      stock.available = Math.max(0, (stock.available ?? 0) - line.qty);
      stock.quantity = Math.max(0, (stock.quantity ?? 0) - line.qty);
      const option = optionOf(stock, line);
      if (option) { option.available = Math.max(0, option.available - line.qty); option.quantity = Math.max(0, option.quantity - line.qty); }
    });
  }
  const reconnect = () => { if (actor && !paying && (disconnected || waiting().length)) loadRegister(); };
  /** Runs every few seconds, on any dashboard page and in the background. A sale the store refused needs a person, so it only gets the slower check. */
  const retrySync = () => { if (disconnected || waiting().some(sale => !sale.problem)) reconnect(); };
  window.addEventListener('online', reconnect);
  // A phone pauses timers while it is locked, so waiting sales go as soon as the screen is back.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) retrySync(); });
  window.addEventListener('offline', () => { if (actor) setDisconnected(true); });
  $('#registerSync').addEventListener('click', reconnect);

  async function refreshVisible() {
    if (disconnected || waiting().length) { if (!document.hidden) reconnect(); return; }
    if (actor && !document.hidden && activeView === 'register-sales') {
      // Someone choosing a date is not interrupted.
      if (!$('#registerPeriod').contains(document.activeElement)) loadHistory(historyPage, true);
      return;
    }
    if (!actor || document.hidden || activeView !== 'register') return;
    try {
      const session = generation;
      const data = await server('?view=summary');
      if (session !== generation) return;
      summary = data.summary;
      if ((data.rate?.lbpPerUsd ?? null) !== (rate?.lbpPerUsd ?? null)) {
        setRate(data.rate); renderBasket();
        if (rate) app.toast('Exchange rate is now $1 = ' + money.lbp(rate.lbpPerUsd));
      }
      renderTotals();
    } catch (error) { if (error.message !== 'unauthorized') return; }
  }

  function show(view) {
    if (activeView === 'register' && view !== 'register' && dirty) flush().catch(quietOffline);
    activeView = view;
    if (!actor) return;
    if (view === 'register') loadRegister();
    if (view === 'register-sales') loadHistory(1);
  }

  /** The banner already says there is no internet, so a draft that cannot be sent needs no message of its own. */
  const quietOffline = error => { if (!error.offline) notice(error); };
  function putProducts(products) {
    productById.clear();
    products.forEach(product => productById.set(product.id, product));
    $('#registerProducts').replaceChildren(...products.map(product => {
      const option = new Option(product.name + ' · ' + dollars(product.unitCents), product.id);
      option.label = product.name + (product.barcode ? ' · ' + product.barcode : '');
      return option;
    }));
  }
  function markDraft(message) {
    $('#registerDraftStatus').textContent = message;
  }
  function renderTotals() {
    const values = summary || { today:{count:0,cents:0}, month:{count:0,cents:0} };
    document.querySelectorAll('[data-register-totals]').forEach(el => {
      el.innerHTML = [
        ['My sales today', values.today.cents, values.today.count],
        ['My sales this month', values.month.cents, values.month.count]
      ].map(([label, value, count]) =>
        `<div class="register-stat"><span>${label}</span><b>${dollars(value)}</b><span>${count} paid sale${count === 1 ? '' : 's'}</span></div>`
      ).join('');
    });
  }

  async function loadRegister(force = false) {
    if (loading || !actor) return;
    loading = true;
    if (!productById.size) markDraft('Loading products…');
    const state = generation;
    try {
      if (waiting().length) await syncOffline();
      if (!force && dirty) await flush();
      const previous = draft?.id;
      const data = await server();
      if (state !== generation) return;
      // A payment started or finished while this was loading. Its answer is older than the sale on screen.
      if (!force && (paying || draft?.id !== previous)) return;
      actor = data.actor;
      putProducts(data.products);
      summary = data.summary; setRate(data.rate);
      // A tab refresh adopts the server's draft. Switching dashboard views keeps an empty local ID.
      if (!dirty || force) { draft = data.draft || (draft && !draft.items.length ? draft : blank()); dirty = false; }
      // Items added during an outage and never sent. A sale the server holds under another ID wins.
      const kept = offline.draft(actor.staffId);
      if (kept?.items.length && !draft.items.length && !dirty || kept && kept.id === data.draft?.id && kept.version === data.draft.version) {
        draft = kept; markChanged();
      }
      offline.saveDraft(actor.staffId, null);
      setDisconnected(false); saveStore();
      if (previous !== draft.id && !paymentAttempt) clearTender();
      renderTotals(); renderBasket(); markDraft(dirty ? 'Saving draft…' : draft.items.length ? 'Draft saved' : '');
      if (!paymentAttempt) await recoverPayment(state);
    } catch (error) {
      if (state !== generation) return;
      if (!error.offline) { notice(error); return; }
      if (!productById.size) {
        const saved = offline.store(actor.staffId);
        if (saved) {
          putProducts(saved.products); summary = saved.summary; setRate(saved.rate);
          draft ||= offline.draft(actor.staffId) || blank();
          renderTotals(); renderBasket(); markDraft('');
        } else markDraft('');
      }
      setDisconnected(true);
    }
    finally { if (state === generation) loading = false; }
  }
  function storageKey() { return 'sama-tender-' + actor?.staffId; }
  function rememberPayment(attempt) {
    paymentAttempt = attempt;
    try {
      if (attempt) localStorage.setItem(storageKey(), JSON.stringify(attempt));
      else localStorage.removeItem(storageKey());
    } catch {}
  }
  async function recoverPayment(state) {
    let saved;
    try { saved = JSON.parse(localStorage.getItem(storageKey()) || 'null'); } catch {}
    if (!saved?.id || !Number.isSafeInteger(saved.cashCents)) return;
    if (saved.id === draft.id) {
      paymentAttempt = saved;
      cashField.value = saved.cashCents ? (saved.cashCents / 100).toFixed(2) : '';
      lbpField.value = saved.cashLbp ? saved.cashLbp.toLocaleString('en-US') : '';
      $('#registerPayment').elements.changeIn.value = saved.changeIn || 'usd';
      renderBasket(); return;
    }
    try {
      const { sale } = await server('?view=invoice&id=' + encodeURIComponent(saved.id));
      if (state === generation) { rememberPayment(null); showInvoice(sale); }
    } catch (error) {
      if (error.status === 404 && state === generation) rememberPayment(null);
      else throw error;
    }
  }

  function saleAmounts(items = draft?.items || []) {
    return items.reduce((result, item) => {
      const subtotal = item.qty * item.unitCents;
      const discount = Math.round(subtotal * item.discount / 10000);
      result.subtotal += subtotal; result.discount += discount; result.total += subtotal - discount;
      return result;
    }, { subtotal: 0, discount: 0, total: 0 });
  }
  function renderBasket() {
    const items = draft?.items || [];
    const locked = paying || !!paymentAttempt;
    $('#registerBasket').innerHTML = items.length ? items.map(line => {
      const product = productById.get(line.id);
      const gross = line.qty * line.unitCents;
      const option = optionOf(product, line);
      const tone = product?.available == null ? 'Count needed' : product.variants && !option
        ? 'Remove this line, then add it again with its size and color' : `${(option || product).available} available`;
      const price = line.unitCents;
      return `<article class="register-line" data-register-line="${esc(lineKey(line))}">
        ${product?.img ? `<img src="${esc(product.img)}" alt="">` : '<span class="register-line__placeholder"></span>'}
        <div class="register-line__info"><b>${esc(product?.name || line.id)}</b>${option ? `<span>${esc(option.option)}</span>` : ''}<small>${dollars(price)} each · ${tone}</small></div>
        <b class="register-line__total">${dollars(gross - Math.round(gross * line.discount / 10000))}</b>
        <div class="register-line__controls">
          <label class="field"><span>Qty</span><input data-register-qty type="number" inputmode="numeric" min="1" max="9999" value="${line.qty}" ${locked ? 'disabled' : ''}></label>
          ${actor?.canDiscount ? `<label class="field"><span>Off %</span><input data-register-discount type="number" inputmode="decimal" min="0" max="100" step="0.01" value="${line.discount / 100}" ${locked ? 'disabled' : ''}></label>` :
            line.discount ? `<button class="btn btn--soft btn--sm" type="button" data-register-zero ${locked ? 'disabled' : ''}>Remove discount</button>` : ''}
          ${isAdmin(actor) && product ? '<button class="btn btn--soft btn--sm" type="button" data-register-manage>Item</button>' : ''}
          <button class="btn btn--ghost btn--sm" type="button" data-register-remove ${locked ? 'disabled' : ''}>Remove</button>
        </div>
      </article>`;
    }).join('') : '<p class="hint">Scan or add an item to start a sale.</p>';
    const { subtotal, discount, total } = saleAmounts(items);
    $('#registerAmounts').innerHTML = [['Subtotal', subtotal], ['Discount', discount], ['Total', total]]
      .map(([label, amount]) => `<div><dt>${label}</dt><dd>${dollars(amount)}</dd></div>`).join('');
    pay.disabled = (items.length === 0 && !paymentAttempt) || paying;
    pay.textContent = paying ? 'Recording…' : paymentAttempt ? 'Retry cash in' : 'Cash in';
    cashField.readOnly = lbpField.readOnly = locked;
    $('#registerPayment').elements.changeIn.forEach(option => { option.disabled = locked; });
    $('#registerExactLbp').disabled = !items.length || locked;
    $('#registerLbpDue').textContent = rate ? money.lbp(money.lbpDue(total, rate.lbpPerUsd)) : '';
    $('#registerClear').disabled = !items.length || locked;
    $('#registerScan').disabled = locked;
    $('#registerExact').disabled = !items.length || locked;
    updateChange();
    renderScannerSale();
  }
  /* ---------------- dollars and Lebanese pounds ---------------- */
  const wholeNumber = value => Number(String(value).replace(/[٠-٩۰-۹]/g, digit => '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹'.indexOf(digit) % 10).replace(/\D/g, '') || 0);
  /** Show a typed pound amount with thousands separators and return its value. */
  function grouped(field) {
    const amount = wholeNumber(field.value);
    field.value = amount ? amount.toLocaleString('en-US') : '';
    return amount;
  }
  function clearTender() {
    cashField.value = lbpField.value = '';
    $('#registerPayment').elements.changeIn.value = 'usd';
  }
  function setRate(next) {
    rate = next || null;
    const short = rate ? '$1 = ' + money.lbp(rate.lbpPerUsd) : '';
    document.querySelectorAll('[data-rate-text]').forEach(label => {
      label.textContent = rate ? short + ' · set by ' + rate.by + ' on ' + date(rate.updatedAt)
        : 'Not set yet. The checkout takes US dollars only.';
    });
    $('#registerRateText').textContent = short || (isAdmin(actor) ? 'Set the exchange rate to take Lebanese pounds.'
      : 'US dollars only. An admin can turn on Lebanese pounds.');
    $('#registerRateEdit').hidden = !isAdmin(actor);
    $('#registerRateEdit').textContent = rate ? 'Change' : 'Set rate';
    $('#registerCashKinds').textContent = rate ? 'US dollars · Lebanese pounds' : 'US dollars';
    for (const id of ['registerLbpField', 'registerExactLbp', 'registerLbpTotal']) $('#' + id).hidden = !rate;
    if (!rate) { lbpField.value = ''; $('#registerPayment').elements.changeIn.value = 'usd'; }
  }
  /** What the customer handed over, valued in cents at the current rate. */
  function tender() {
    const total = saleAmounts().total;
    const usd = cashField.value === '' ? 0 : cents(cashField.value);
    const pounds = rate ? wholeNumber(lbpField.value) : 0;
    const paid = usd + (pounds ? money.lbpValue(pounds, rate.lbpPerUsd) : 0);
    return { total, usd, pounds, paid, due: Math.max(0, total - paid), change: Math.max(0, paid - total) };
  }
  function updateChange() {
    const { usd, pounds, due, change } = tender();
    const form = $('#registerPayment').elements;
    const inPounds = !!rate && form.changeIn.value === 'lbp';
    const other = rate && change ? (inPounds ? dollars(change) : money.lbp(money.lbpChange(change, rate.lbpPerUsd))) : '';
    $('#registerChange').textContent = inPounds ? money.lbp(money.lbpChange(change, rate.lbpPerUsd)) : dollars(change);
    $('#registerChangeOther').textContent = other ? 'or ' + other : '';
    $('#registerChangeIn').hidden = !rate || !change;
    $('#registerDueRow').hidden = !due || !(usd || pounds);
    $('#registerDue').textContent = dollars(due) + (rate ? ' or ' + money.lbp(money.lbpDue(due, rate.lbpPerUsd)) : '');
  }
  function openRate() {
    if (!isAdmin(actor)) return;
    rateForm.elements.rate.value = rate ? rate.lbpPerUsd.toLocaleString('en-US') : '';
    rateExample();
    const history = rate?.history || [];
    $('#rateHistoryBox').hidden = history.length < 2;
    $('#rateHistory').innerHTML = history.map(entry =>
      `<li>${esc(money.lbp(entry.lbpPerUsd))} · ${esc(entry.by)} · ${esc(date(entry.updatedAt))}</li>`).join('');
    if (!rateDialog.open) rateDialog.showModal();
    rateForm.elements.rate.select();
  }
  function rateExample() {
    const value = wholeNumber(rateForm.elements.rate.value);
    $('#rateExample').textContent = money.validRate(value)
      ? 'Example: a $25.00 sale is ' + money.lbp(money.lbpDue(2500, value)) + '.'
      : rate ? 'Now: $1 = ' + money.lbp(rate.lbpPerUsd) + '.' : 'No rate is set yet.';
  }
  rateForm.elements.rate.addEventListener('input', event => { grouped(event.target); rateExample(); });
  rateForm.addEventListener('submit', async event => {
    event.preventDefault();
    const value = wholeNumber(rateForm.elements.rate.value);
    if (!money.validRate(value)) { notice(new Error('Enter a rate between LBP 1,000 and LBP 10,000,000 for $1.')); return; }
    // A missing or extra digit is the usual mistake, so a big jump needs a second look.
    if (rate && Math.abs(value - rate.lbpPerUsd) / rate.lbpPerUsd > 0.2 &&
        !confirm('This is far from the current rate of ' + money.lbp(rate.lbpPerUsd) + '.\n\nSave $1 = ' + money.lbp(value) + '?')) return;
    const button = event.submitter;
    button.disabled = true;
    try {
      const data = await server('', 'POST', { action: 'rate', lbpPerUsd: value });
      setRate(data.rate); renderBasket();
      rateDialog.close();
      app.toast('Exchange rate saved: $1 = ' + money.lbp(value), 'ok');
    } catch (error) { notice(error); }
    finally { button.disabled = false; }
  });
  lbpField.addEventListener('input', () => { grouped(lbpField); updateChange(); });
  $('#registerChangeIn').addEventListener('change', updateChange);
  $('#registerExactLbp').addEventListener('click', () => {
    if (!rate) return;
    const usd = cashField.value === '' ? 0 : cents(cashField.value);
    lbpField.value = money.lbpDue(Math.max(0, saleAmounts().total - usd), rate.lbpPerUsd).toLocaleString('en-US');
    grouped(lbpField); updateChange();
  });
  function markChanged() {
    dirty = true;
    markDraft('Saving draft…');
    clearTimeout(timer);
    timer = setTimeout(() => flush().catch(quietOffline), 250);
    renderBasket();
  }
  async function flush() {
    clearTimeout(timer);
    if (saving) { await saving; if (dirty) return flush(); return; }
    if (!dirty || !draft || !actor) return;
    const state = generation;
    const sent = structuredClone(draft);
    dirty = false;
    // A waiting sale still holds this cashier's draft on the server, so it goes first.
    const operation = (waiting().length ? syncOffline() : Promise.resolve()).then(() => server('', 'PUT', sent)).then(({ draft: saved }) => {
      if (state !== generation) return;
      offline.saveDraft(actor.staffId, null);
      if (disconnected) setDisconnected(false);
      if (!dirty) {
        const changedPrice = saved.items.some((item, index) => item.unitCents !== sent.items[index].unitCents);
        draft = saved;
        if (changedPrice) { renderBasket(); app.toast('Prices refreshed. Review the new total.'); }
        markDraft(draft.items.length ? 'Draft saved' : '');
      } else draft.version = saved.version;
    }).catch(error => {
      if (state === generation) {
        dirty = true; markDraft(error.offline ? 'Kept on this device' : 'Draft needs saving');
        if (error.offline) { offline.saveDraft(actor.staffId, draft); setDisconnected(true); }
      }
      throw error;
    });
    saving = operation;
    try { await operation; }
    finally { if (state === generation && saving === operation) saving = null; }
    if (dirty && state === generation) return flush();
  }

  /* ---------------- scanning ---------------- */
  let tones, unknownCode = '';
  const scanSound = $('#registerScanSound');
  const soundOn = () => { try { return localStorage.getItem('sama-scan-sound') !== 'off'; } catch { return true; } };
  function paintSound() {
    scanSound.setAttribute('aria-pressed', String(soundOn()));
    scanSound.textContent = soundOn() ? 'Scan sound on' : 'Scan sound off';
  }
  scanSound.hidden = !window.AudioContext && !window.webkitAudioContext;
  paintSound();
  scanSound.addEventListener('click', () => {
    try { localStorage.setItem('sama-scan-sound', soundOn() ? 'off' : 'on'); } catch {}
    paintSound(); beep(true);
  });
  /** One short high beep for a good scan, two low tones for a problem. */
  function beep(ok) {
    if (navigator.userActivation?.hasBeenActive !== false) navigator.vibrate?.(ok ? 35 : [70, 50, 70]);
    if (!soundOn()) return;
    try {
      tones ||= new (window.AudioContext || window.webkitAudioContext)();
      if (tones.state === 'suspended') tones.resume();
      for (const [frequency, delay, length] of ok ? [[1320, 0, .09]] : [[250, 0, .16], [190, .2, .24]]) {
        const start = tones.currentTime + delay;
        const tone = tones.createOscillator(), volume = tones.createGain();
        tone.type = ok ? 'sine' : 'square';
        tone.frequency.value = frequency;
        volume.gain.setValueAtTime(ok ? .12 : .06, start);
        volume.gain.exponentialRampToValueAtTime(.001, start + length);
        tone.connect(volume).connect(tones.destination);
        tone.start(start); tone.stop(start + length + .02);
      }
    } catch {}
  }
  /** The line under the search box that says what the last scan did. `code` is a code no item answers to. */
  function scanResult(text, tone = '', code = '') {
    const box = $('#registerScanResult');
    unknownCode = code;
    box.textContent = text; box.dataset.tone = tone; box.hidden = !text;
    $('#registerLinkCode').hidden = !code || !isAdmin(actor);
    if (code && isAdmin(actor)) $('#registerLinkCode').scrollIntoView({ block: 'nearest' });
  }

  /** What a code stands for: `{ product, option }`, where `option` is the exact size and color when the code names one. */
  function lookup(value) {
    const code = value.trim();
    if (!code) return null;
    const products = [...productById.values()];
    const label = code.match(/^sama:([a-z0-9][a-z0-9_-]{0,40})(?::(.*))?$/i);
    if (label) {
      const product = productById.get(label[1]) || products.find(item => item.id.toLowerCase() === label[1].toLowerCase());
      if (!product) return null;
      let key;
      try { key = label[2] === undefined ? undefined : decodeURIComponent(label[2]); } catch {}
      const option = key === undefined ? undefined : product.variants?.find(row => row.key === key) ||
        product.variants?.find(row => row.key.toLowerCase() === key.toLowerCase());
      return { product, option };
    }
    if (/^sama:/i.test(code)) return null;
    const wanted = money.scanKey(code);
    for (const product of products) {
      const option = product.variants?.find(row => row.code && money.scanKey(row.code) === wanted);
      if (option) return { product, option };
    }
    // A scanned manufacturer code takes priority over similarly named catalog entries.
    const alias = products.find(product => [product.barcode, product.serial, product.qrCode].some(used => used && money.scanKey(used) === wanted));
    if (alias) return { product: alias };
    if (productById.has(code)) return { product: productById.get(code) };
    const names = products.filter(product => product.name.toLowerCase() === code.toLowerCase() || product.nameAr === code);
    return names.length === 1 ? { product: names[0] } : null;
  }
  /** Add what a scanned or typed code stands for. `codes` lists the ways one scan may be read. */
  async function scanToSale(codes) {
    const tried = [...new Set(codes.map(code => code.trim()).filter(Boolean))];
    if (!tried.length || !actor) return false;
    if (!productById.size) await loadRegister();
    let match = tried.map(lookup).find(Boolean);
    // An item added to the catalogue a moment ago is not on this screen yet.
    if (!match && !paying && !paymentAttempt) { await loadRegister(); match = tried.map(lookup).find(Boolean); }
    if (!match) {
      beep(false);
      scanResult('No item has the code ' + tried[0] + '.' + (isAdmin(actor) ? '' : ' Ask an admin to link it.'), 'error', tried[0]);
      return false;
    }
    const { product } = match;
    const finish = option => {
      try {
        const qty = add(product, option);
        beep(true);
        scanResult(nameOf(product, option) + ' · ' + qty + ' in sale', 'success');
        const line = document.querySelector('[data-register-line="' + CSS.escape(lineKey({ id: product.id, size: option?.size, color: option?.color })) + '"]');
        line?.classList.add('is-scanned');
        line?.scrollIntoView({ block: 'nearest' });
        return true;
      } catch (error) { beep(false); scanResult(error.message, 'error'); return false; }
    };
    if (match.option || !product.variants) return finish(match.option);
    withOption(product, finish);
    return true;
  }

  /* A handheld scanner types a code very fast and ends with Enter. Catch that anywhere on the Checkout screen,
     so the cashier never has to tap the search box first. Keys are also read by their position on the keyboard,
     so a scan still works while the computer's keyboard is set to Arabic. */
  const SHIFTED = { Digit1:'!', Digit2:'@', Digit3:'#', Digit4:'$', Digit5:'%', Digit6:'^', Digit7:'&', Digit8:'*', Digit9:'(', Digit0:')',
    Minus:'_', Equal:'+', BracketLeft:'{', BracketRight:'}', Backslash:'|', Semicolon:':', Quote:'"', Comma:'<', Period:'>', Slash:'?', Backquote:'~' };
  const PLAIN = { Minus:'-', Equal:'=', BracketLeft:'[', BracketRight:']', Backslash:'\\', Semicolon:';', Quote:"'", Comma:',', Period:'.', Slash:'/',
    Backquote:'`', Space:' ', NumpadDecimal:'.', NumpadSubtract:'-', NumpadAdd:'+', NumpadDivide:'/', NumpadMultiply:'*' };
  function keyByPosition(event) {
    const { code, shiftKey } = event;
    if (/^Key[A-Z]$/.test(code)) return shiftKey !== event.getModifierState('CapsLock') ? code[3] : code[3].toLowerCase();
    if (/^Digit\d$/.test(code)) return shiftKey ? SHIFTED[code] : code[5];
    if (/^Numpad\d$/.test(code)) return code[6];
    if (Object.hasOwn(PLAIN, code)) return shiftKey && SHIFTED[code] ? SHIFTED[code] : PLAIN[code];
    return event.key.length === 1 ? event.key : '';
  }
  const burst = { byKey: '', byCode: '', last: 0, field: null, before: '' };
  document.addEventListener('keydown', event => {
    if (!actor || event.ctrlKey || event.metaKey || event.altKey || event.isComposing || ['Shift', 'CapsLock'].includes(event.key)) return;
    const now = performance.now();
    if (event.key !== 'Enter') {
      const typed = keyByPosition(event);
      if (!typed) { burst.byCode = ''; return; }
      if (!burst.byCode || now - burst.last > 80) {
        burst.byKey = burst.byCode = '';
        burst.field = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement ? event.target : null;
        burst.before = burst.field?.value ?? '';
      }
      burst.byKey += event.key.length === 1 ? event.key : '';
      burst.byCode += typed;
      burst.last = now;
      return;
    }
    const { byKey, byCode, field, before } = burst;
    const scan = byCode.length >= 4 && now - burst.last < 150;
    burst.byCode = '';
    if (!scan || picker.open) return;
    // What the computer typed is right unless its keyboard layout turned the code into other letters.
    const codes = /^[\x20-\x7e]+$/.test(byKey) ? [byKey, byCode] : [byCode, byKey];
    if (scanner.open) {
      event.preventDefault();
      scanned(scanMode.startsWith('bind') ? codes[0] : codes.find(lookup) || codes[0]);
      return;
    }
    if (field && Object.hasOwn(field.dataset, 'scanField') && field.getClientRects().length) {
      // A code scanned into an item's code box stays there. Enter must not save the item half-filled.
      event.preventDefault();
      if (codes[0] !== byKey) field.value = codes[0];
      return;
    }
    if (activeView !== 'register' || [...document.querySelectorAll('dialog[open]')].some(dialog => dialog !== invoiceDialog)) return;
    event.preventDefault();
    event.stopPropagation();
    if (field?.isConnected) {
      field.value = field === barcodeField ? '' : before;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
    if (invoiceDialog.open) invoiceDialog.close();
    scanToSale(codes);
  }, true);
  /** Run `done(option)` at once, or after the cashier picks a size and color when those are counted. */
  function withOption(product, done) {
    if (!product.variants) { done(); return; }
    if (product.variants.length === 1) { done(product.variants[0]); return; }
    $('#optionPickerTitle').textContent = product.name;
    $('#optionPickerRows').replaceChildren(...product.variants.map(option => {
      const button = document.createElement('button');
      const inSale = draft?.items.find(line => line.id === product.id && optionKey(line) === option.key)?.qty || 0;
      const left = option.available - inSale;
      button.type = 'button'; button.disabled = left < 1;
      button.innerHTML = `<b>${esc(option.option)}</b><small>${left < 1 ? 'None left' : left + ' left'}</small>`;
      button.addEventListener('click', () => { picker.close(); done(option); });
      return button;
    }));
    if (!picker.open) picker.showModal();
  }
  function add(product, option) {
    if (!draft || paying || paymentAttempt) throw new Error('Wait for the current payment to finish.');
    const chosen = option ? { size: option.size, color: option.color } : {};
    const line = draft.items.find(item => lineKey(item) === lineKey({ id: product.id, ...chosen }));
    const qty = (line?.qty || 0) + 1;
    if (product.available === null) throw new Error('Set a starting stock quantity for ' + product.name + ' first.');
    if (qty > lineLimit(product, line || { id: product.id, ...chosen, qty: 0 })) {
      const left = (option || product).available;
      throw new Error(left > 0 ? 'Only ' + left + ' of ' + nameOf(product, option) + (left === 1 ? ' is' : ' are') + ' in stock.'
        : nameOf(product, option) + ' is out of stock.');
    }
    if (!line && draft.items.length >= 100) throw new Error('This sale has reached 100 different items.');
    if (line) line.qty = qty;
    else draft.items.push({ id: product.id, ...chosen, qty, unitCents: product.unitCents, discount: 0 });
    markChanged();
    return qty;
  }

  $('#registerLookup').addEventListener('submit', async event => {
    event.preventDefault();
    const code = barcodeField.value;
    barcodeField.value = '';
    if (!await scanToSale([code]) && !barcodeField.value) barcodeField.value = code;
  });
  $('#registerBasket').addEventListener('change', event => {
    if (!draft || paymentAttempt || paying) return;
    const field = event.target;
    const line = draft.items.find(item => lineKey(item) === field.closest('[data-register-line]')?.dataset.registerLine);
    if (!line) return;
    const value = Number(field.value);
    if (Object.hasOwn(field.dataset, 'registerQty')) {
      if (!field.value || !Number.isInteger(value) || value < 1 || value > lineLimit(productById.get(line.id), line)) {
        field.value = line.qty; notice(new Error('Enter a whole quantity within available stock.')); return;
      }
      line.qty = value;
    } else if (Object.hasOwn(field.dataset, 'registerDiscount') && actor.canDiscount) {
      if (!field.value || !field.checkValidity()) { field.value = line.discount / 100; notice(new Error('Enter a discount between 0 and 100%.')); return; }
      line.discount = Math.round(value * 100);
    } else return;
    markChanged();
  });
  $('#registerBasket').addEventListener('click', event => {
    const button = event.target.closest('button');
    const id = button?.closest('[data-register-line]')?.dataset.registerLine;
    if (!id || !draft || paymentAttempt || paying) return;
    if (Object.hasOwn(button.dataset, 'registerManage') && isAdmin(actor)) openItem(draft.items.find(item => lineKey(item) === id)?.id);
    if (Object.hasOwn(button.dataset, 'registerRemove')) { draft.items = draft.items.filter(item => lineKey(item) !== id); markChanged(); }
    if (Object.hasOwn(button.dataset, 'registerZero')) { draft.items.find(item => lineKey(item) === id).discount = 0; markChanged(); }
  });
  $('#registerClear').addEventListener('click', () => {
    if (!draft || paymentAttempt || paying) return;
    draft.items = []; clearTender(); markChanged();
  });
  $('#registerExact').addEventListener('click', () => {
    const pounds = rate ? wholeNumber(lbpField.value) : 0;
    const rest = Math.max(0, saleAmounts().total - (pounds ? money.lbpValue(pounds, rate.lbpPerUsd) : 0));
    cashField.value = rest ? (rest / 100).toFixed(2) : '';
    updateChange();
  });
  cashField.addEventListener('input', updateChange);
  $('#registerRefresh').addEventListener('click', async () => {
    if (paying || paymentAttempt) return;
    // Save this device's sale first. A dropped connection gets one more try, so the reload cannot lose unsaved items.
    for (let attempt = 1; ; attempt++) {
      try { await flush(); break; }
      catch (error) {
        if (error.data?.code === 'draft') break;
        if (!error.offline || attempt === 2) { notice(error); return; }
        await new Promise(resolve => setTimeout(resolve, 600));
      }
    }
    await loadRegister(true);
    if (draft?.items.length) { dirty = true; flush().catch(error => notice(error)); }
  });

  $('#registerPayment').addEventListener('submit', async event => {
    event.preventDefault();
    if (paying || !draft || !actor) return;
    const state = generation;
    paying = true;
    let attempt = paymentAttempt;
    $('#registerError').hidden = true;
    renderBasket();
    try {
      if (!paymentAttempt) {
        const expectedCents = saleAmounts().total;
        const { usd: cashCents, pounds, paid } = tender();
        if (!cashField.checkValidity() || !Number.isSafeInteger(cashCents) || cashCents < 0 || (!cashCents && !pounds && expectedCents > 0) ||
            paid < expectedCents) throw new Error('Cash received must cover the sale total.');
        const changeIn = rate && paid > expectedCents ? $('#registerPayment').elements.changeIn.value : 'usd';
        attempt = {
          action: 'cash', id: draft.id, expectedCents, cashCents,
          ...(pounds || changeIn === 'lbp' ? { cashLbp: pounds, changeIn, rate: rate.lbpPerUsd } : {})
        };
        await flush();
        if (saleAmounts().total !== expectedCents) throw new Error('The price changed. Review the total, then cash in again.');
        rememberPayment({ ...attempt, version: draft.version });
      }
      const result = await server('', 'POST', paymentAttempt);
      if (state !== generation) return;
      rememberPayment(null);
      takeStock(result.sale.lines);
      draft = blank(); dirty = false; clearTender(); summary = result.summary;
      markDraft(''); renderTotals(); saveStore();
      app.toast('Payment recorded and stock updated.', 'ok');
      showInvoice(result.sale); app.refreshStock();
    } catch (error) {
      if (state !== generation) return;
      // Same sale ID as the attempt: if it did reach the store before the line dropped, syncing changes nothing.
      if (error.offline && attempt && draft.items.length) {
        try { finishOffline(attempt); } catch (problem) { notice(problem, true); }
        return;
      }
      if (error.status && error.status < 500 && error.status !== 401) rememberPayment(null);
      if (error.data?.code === 'rate') setRate(error.data.rate);
      notice(error, true);
    } finally {
      if (state === generation) { paying = false; renderBasket(); }
    }
  });

  function library(file, global) {
    if (window[global]) return Promise.resolve(window[global]);
    if (!downloads.has(file)) {
      downloads.set(file, new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = new URL('vendor/' + file, scriptBase).href;
        script.onload = () => window[global] ? resolve(window[global]) : reject(new Error('Could not load the scanner tools.'));
        script.onerror = () => { downloads.delete(file); script.remove(); reject(new Error('Could not load the scanner tools.')); };
        document.head.append(script);
      }));
    }
    return downloads.get(file);
  }

  function scannerStatus(text, tone = '') {
    const status = $('#registerScannerStatus');
    status.textContent = text;
    status.dataset.tone = tone;
  }

  function renderScannerSale() {
    if (!scanner.open || scanMode !== 'sale') return;
    const items = draft?.items || [];
    const units = items.reduce((total, item) => total + item.qty, 0);
    $('#registerScannerCount').textContent = units + (units === 1 ? ' item in sale' : ' items in sale');
    $('#registerScannerTotal').textContent = dollars(saleAmounts(items).total);
    const result = $('#registerScannerResult');
    result.hidden = !lastProduct;
    if (!lastProduct) return;
    const image = $('#registerScannerItemImage');
    image.hidden = !lastProduct.img;
    if (lastProduct.img && image.getAttribute('src') !== lastProduct.img) image.src = lastProduct.img;
    const chosen = { id: lastProduct.id, size: lastOption?.size, color: lastOption?.color };
    const line = items.find(item => lineKey(item) === lineKey(chosen));
    const qty = line?.qty ?? 0;
    $('#registerScannerItemName').textContent = nameOf(lastProduct, lastOption);
    $('#registerScannerItemPrice').textContent = dollars(lastProduct.unitCents) + ' each';
    $('#registerScannerItemQty').textContent = qty;
    $('#registerScannerMinus').disabled = qty === 0;
    $('#registerScannerPlus').disabled = qty >= lineLimit(lastProduct, line || { ...chosen, qty: 0 });
  }

  function stopVideo() {
    scanVersion++;
    clearTimeout(scanTimer);
    clearTimeout(frameTimer);
    scannerFrame.classList.remove('is-read');
    scannerVideo.srcObject?.getTracks().forEach(track => track.stop());
    scannerVideo.srcObject = null;
    torch.hidden = true;
    torch.setAttribute('aria-pressed', 'false');
  }
  scanner.addEventListener('close', () => {
    if (!scanner.open) stopVideo();
  });

  function scanned(code) {
    if (!scanner.open || picker.open) return;
    const value = code.trim();
    if (!value) return;
    if (scanMode.startsWith('bind')) {
      const anyText = scanMode === 'bind-qr';
      if (anyText ? value.length > 512 || /[<>\x00-\x1f\x7f]/.test(value) : !/^[a-z0-9][\w./-]{0,63}$/i.test(value)) {
        beep(false);
        scannerStatus('This label does not contain a supported code.', 'error');
        return;
      }
      bindField.value = value;
      beep(true); stopVideo(); scanner.close();
      return;
    }
    const match = lookup(value);
    if (!match) {
      beep(false);
      scannerStatus('No item matches this code. Check the label or enter the serial number.', 'error');
      return;
    }
    const { product, option } = match;
    if (scanMode === 'restock') {
      beep(true); stopVideo(); scanner.close();
      if (product.variants) app.openStock(product.id); else openItem(product.id);
      return;
    }
    if (option || !product.variants) addScanMatch(product, option);
    else withOption(product, chosen => addScanMatch(product, chosen));
  }

  function addScanMatch(product, option) {
    try {
      const qty = add(product, option);
      lastProduct = product; lastOption = option;
      $('#registerScannerCode').value = '';
      scannerStatus(nameOf(product, option) + ' added · ' + qty + ' in sale', 'success');
      scannerFrame.classList.add('is-read');
      clearTimeout(frameTimer);
      frameTimer = setTimeout(() => scannerFrame.classList.remove('is-read'), 480);
      renderScannerSale();
      beep(true);
    } catch (error) { beep(false); scannerStatus(error.message, 'error'); }
  }

  function showManualEntry(open, focus = false) {
    scannerLookup.hidden = !open;
    $('#registerScannerManual').setAttribute('aria-expanded', String(open));
    if (open && focus) $('#registerScannerCode').focus();
  }

  function cameraFallback(message) {
    stopVideo();
    $('#registerCameraWindow').hidden = true;
    $('#registerScannerRetry').hidden = false;
    scannerStatus(message, 'error');
    showManualEntry(true);
  }

  async function startCamera() {
    const version = ++scanVersion;
    const current = () => scanner.open && version === scanVersion;
    const gate = scanEngine.scanGate();
    const cameraWindow = $('#registerCameraWindow');
    cameraWindow.hidden = false;
    $('#registerScannerRetry').hidden = true;
    scannerStatus('Starting camera…');
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera unavailable.');
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }
      });
      if (!current()) { stream.getTracks().forEach(track => track.stop()); return; }
      scannerVideo.srcObject = stream;
      const track = stream.getVideoTracks()[0];
      track?.addEventListener('ended', () => {
        if (current()) cameraFallback('The camera stopped. Use a photo or enter the code.');
      }, { once: true });
      torch.hidden = !track?.getCapabilities?.().torch;
      const [, decode] = await Promise.all([
        scannerVideo.play(),
        scanEngine.createDecoder(async () => {
          const zxing = await library('scanner.js', 'ZXingBrowser');
          return new zxing.BrowserMultiFormatReader();
        })
      ]);
      if (!current()) return;
      if ($('#registerScannerStatus').textContent === 'Starting camera…') scannerStatus('Center the QR code or barcode in the frame.');

      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d', { willReadFrequently: true });
      let previousTime = -1;
      async function readFrame() {
        if (!current()) return;
        const began = performance.now();
        try {
          // Do not decode the same frame repeatedly when the camera freezes or is paused.
          if (photoReading !== version && scannerVideo.readyState >= 2 && scannerVideo.currentTime !== previousTime) {
            previousTime = scannerVideo.currentTime;
            const crop = scanEngine.cropForFrame(
              scannerVideo.videoWidth, scannerVideo.videoHeight,
              scannerVideo.getBoundingClientRect(), scannerFrame.getBoundingClientRect()
            );
            if (crop.width > 0 && crop.height > 0) {
              const scale = Math.min(1, 960 / Math.max(crop.width, crop.height));
              const width = Math.round(crop.width * scale), height = Math.round(crop.height * scale);
              if (canvas.width !== width) canvas.width = width;
              if (canvas.height !== height) canvas.height = height;
              context.drawImage(scannerVideo, crop.left, crop.top, crop.width, crop.height, 0, 0, width, height);
              const code = (await decode(canvas))?.trim();
              if (code !== undefined && current() && photoReading !== version && gate(code, performance.now())) scanned(code);
            }
          }
        } catch {
          if (current()) cameraFallback('Live scanning stopped. Use a photo, enter the code, or restart the camera.');
          return;
        }
        if (current()) scanTimer = setTimeout(readFrame, Math.max(16, 140 - (performance.now() - began)));
      }
      readFrame();
    } catch (error) {
      if (!current()) return;
      cameraFallback(error.name === 'NotAllowedError'
        ? 'Camera access is blocked. Allow it in your browser settings, or scan a photo.'
        : 'Camera unavailable. Scan a photo or enter the code.');
    }
  }

  async function openScanner(mode, field = null) {
    const binding = mode.startsWith('bind');
    if (!actor || scanner.open || (mode !== 'sale' && !isAdmin(actor))) return;
    if (!productById.size && !binding) await loadRegister();
    if (!actor || scanner.open) return;
    if (!productById.size && !binding) {
      notice(new Error('Product codes are not loaded yet. Try again in a moment.'));
      return;
    }
    scanMode = mode; bindField = field;
    lastProduct = lastOption = null;
    $('#registerScannerTitle').textContent = ({
      restock:'Scan to restock', 'bind-qr':'Link a QR code', 'bind-serial':'Link a serial code', 'bind-code':'Link a code'
    })[mode] || 'Scan QR or barcode';
    $('#registerScannerDone').textContent = mode === 'sale' ? 'Done' : 'Close';
    $('#registerScannerResult').hidden = true;
    $('#registerScannerCart').hidden = mode !== 'sale';
    $('#registerScannerCode').value = '';
    showManualEntry(false);
    scanner.showModal();
    renderScannerSale();
    startCamera();
  }

  $('#registerScan').addEventListener('click', () => openScanner('sale'));
  $('#registerRestock').addEventListener('click', () => openScanner('restock'));
  $('#registerBindQR').addEventListener('click', () => openScanner('bind-qr', $('#registerItemQR')));
  $('#registerBindSerial').addEventListener('click', () => openScanner('bind-serial', $('#registerSerial')));
  $('#registerVariantCodes').addEventListener('click', event => {
    const index = event.target.closest('[data-variant-scan]')?.dataset.variantScan;
    if (index !== undefined) openScanner('bind-code', document.querySelector('[data-variant-code="' + index + '"]'));
  });
  $('#registerScannerRetry').addEventListener('click', startCamera);
  $('#registerScannerManual').addEventListener('click', () => showManualEntry(scannerLookup.hidden, true));
  $('#registerScannerPlus').addEventListener('click', () => { if (lastProduct) addScanMatch(lastProduct, lastOption); });
  $('#registerScannerMinus').addEventListener('click', () => {
    const item = lastProduct && draft?.items.find(item => lineKey(item) === lineKey({ id: lastProduct.id, size: lastOption?.size, color: lastOption?.color }));
    if (!item || paying || paymentAttempt) return;
    if (--item.qty === 0) draft.items = draft.items.filter(line => line !== item);
    markChanged();
    scannerStatus(item.qty ? lastProduct.name + ' · ' + item.qty + ' in sale' : lastProduct.name + ' removed', 'success');
  });
  torch.addEventListener('click', async () => {
    const track = scannerVideo.srcObject?.getVideoTracks()[0];
    if (!track) return;
    const on = torch.getAttribute('aria-pressed') !== 'true';
    torch.disabled = true;
    try {
      await track.applyConstraints({ advanced: [{ torch: on }] });
      if (scannerVideo.srcObject?.getVideoTracks()[0] === track) torch.setAttribute('aria-pressed', String(on));
    } catch { scannerStatus('The flashlight is unavailable on this camera.', 'error'); }
    finally { torch.disabled = false; }
  });
  scannerLookup.addEventListener('submit', event => {
    event.preventDefault(); scanned($('#registerScannerCode').value);
  });
  $('#registerScanPhoto').addEventListener('change', async event => {
    const input = event.target, photo = input.files[0];
    input.value = '';
    if (!photo || photoReading === scanVersion) return;
    const version = scanVersion;
    const url = URL.createObjectURL(photo);
    photoReading = version;
    scannerStatus('Reading the photo…');
    try {
      const zxing = await library('scanner.js', 'ZXingBrowser');
      const result = await new zxing.BrowserMultiFormatReader().decodeFromImageUrl(url);
      if (scanner.open && version === scanVersion) scanned(result.getText());
    } catch {
      if (scanner.open && version === scanVersion) scannerStatus('No code found in this photo. Try a closer, sharper picture.', 'error');
    } finally {
      if (photoReading === version) photoReading = null;
      URL.revokeObjectURL(url);
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && scanner.open && scannerVideo.srcObject && photoReading !== scanVersion) {
      cameraFallback('Camera paused. Tap Start camera to continue.');
    }
  });

  async function openItem(id) {
    if (!isAdmin(actor)) return;
    if (!productById.has(id)) await loadRegister();
    const product = productById.get(id);
    if (!product) { notice(new Error('Item is no longer in the catalog.')); return; }
    stockItemId = id;
    $('#registerItemTitle').textContent = product.name;
    $('#registerItemStock').textContent = product.quantity === null
      ? 'Enter the first quantity on hand.' : `${product.quantity} on hand · ${product.available} available`;
    $('#registerStockLabel').textContent = product.quantity === null ? 'Starting stock' : 'Units to add';
    $('#registerStockAdd').value = '';
    $('#registerStockLabel').closest('label').hidden = !!product.variants;
    $('#registerItemOptions').hidden = false;
    $('#registerStockAdd').min = product.quantity === null ? '0' : '1';
    $('#registerItemBarcode').value = product.barcode;
    $('#registerSerial').value = product.serial;
    $('#registerItemQR').value = product.qrCode;
    const sizes = $('#registerVariantCodes');
    sizes.hidden = !product.variants?.length;
    sizes.innerHTML = sizes.hidden ? '' : '<b>A code for each size and color</b>' +
      '<p class="hint">Scan or type the serial or barcode on each piece. One scan at the checkout then adds that exact size and color.</p>' +
      product.variants.map((row, index) => `<div class="stock-option"><span><b>${esc(row.option)}</b></span>
        <input data-variant-code="${index}" data-scan-field maxlength="64" value="${esc(row.code)}" aria-label="Code for ${esc(row.option)}" autocomplete="off" autocapitalize="none" spellcheck="false" />
        <button class="btn btn--soft btn--xs" type="button" data-variant-scan="${index}">Scan</button></div>`).join('');
    $('#registerPrice').value = product.storePriceCents === null ? '' : (product.storePriceCents / 100).toFixed(2);
    $('#registerPrice').placeholder = (product.websitePriceCents / 100).toFixed(2);
    $('#registerCost').value = product.costCents === null ? '' : (product.costCents / 100).toFixed(2);
    if (!itemDialog.open) itemDialog.showModal();
    (product.variants ? $('#registerItemOptions') : $('#registerStockAdd')).focus();
  }
  $('#registerItemOptions').addEventListener('click', () => { itemDialog.close(); app.openStock(stockItemId); });
  document.addEventListener('click', event => {
    const close = event.target.closest('[data-register-close]');
    if (close) close.closest('dialog')?.close();
    if (event.target.closest('[data-rate-edit]')) openRate();
    const stock = event.target.closest('[data-pos-item]');
    if (stock) openItem(stock.dataset.posItem);
  });
  document.querySelectorAll('.register-dialog').forEach(dialog => dialog.addEventListener('close', () => {
    dialog.querySelector('[data-dialog-error]')?.remove();
  }));

  $('#registerItemForm').addEventListener('submit', async event => {
    event.preventDefault();
    const product = productById.get(stockItemId);
    if (!product || !isAdmin(actor)) return;
    const button = event.submitter;
    if (button?.disabled) return;
    if (button) button.disabled = true;
    const amount = $('#registerStockAdd').value;
    const price = $('#registerPrice').value;
    const cost = $('#registerCost').value;
    // Send changed fields only so a restock does not overwrite unrelated barcode or price edits.
    const edits = {
      barcode: $('#registerItemBarcode').value.trim(), serial: $('#registerSerial').value.trim(),
      qrCode: $('#registerItemQR').value.trim(), storePriceCents: price === '' ? null : cents(price),
      costCents: cost === '' ? null : cents(cost)
    };
    const changes = Object.fromEntries(Object.entries(edits).filter(([key, value]) => product[key] !== value));
    const sizeCodes = Object.fromEntries([...document.querySelectorAll('[data-variant-code]')]
      .map(input => [product.variants?.[input.dataset.variantCode], input.value.trim()])
      .filter(([row, code]) => row && row.code !== code).map(([row, code]) => [row.key, code]));
    if (Object.keys(sizeCodes).length) changes.variantCodes = sizeCodes;
    const payload = { id: product.id, ...(amount === '' ? {} : { add: Number(amount) }), changes };
    const key = JSON.stringify(payload);
    if (amount === '' && !Object.keys(changes).length) { itemDialog.close(); if (button) button.disabled = false; return; }
    if (stockAttempt?.key !== key) stockAttempt = { key, id: crypto.randomUUID() };
    try {
      const data = await server('', 'PATCH', { ...payload, requestId: stockAttempt.id });
      stockAttempt = null;
      productById.set(data.product.id, data.product);
      renderBasket(); app.refreshStock();
      itemDialog.close();
      app.toast('Item saved. ' + (data.product.quantity ?? 'No starting count') + ' on hand.', 'ok');
    } catch (error) { notice(error); }
    finally { if (button) button.disabled = false; }
  });

  /* ---------------- QR labels ---------------- */
  const labelDialog = $('#registerLabelDialog'), labelForm = $('#registerLabelForm');
  let labelProduct = null, labelTurn = 0;
  const labelOption = index => labelProduct.variants?.length ? labelProduct.variants[index] : undefined;
  async function drawLabels() {
    const turn = ++labelTurn;
    const qr = await library('qr.js', 'qrcode');
    if (turn !== labelTurn || !labelProduct) return;
    const rows = [...labelForm.querySelectorAll('[data-label-copies]')].map(input => ({
      option: labelOption(input.dataset.labelCopies), copies: Math.max(0, Math.floor(Number(input.value) || 0))
    })).filter(row => row.copies);
    const total = rows.reduce((sum, row) => sum + row.copies, 0);
    $('#registerLabelCount').textContent = total > 200 ? 'Print at most 200 labels at a time.' : total + (total === 1 ? ' label' : ' labels') + ' to print';
    $('#registerPrintLabel').disabled = !total || total > 200;
    $('#registerLabelPrint').innerHTML = total > 200 ? '' : rows.map(({ option, copies }) => {
      // The size and color travel inside the label, so a scan adds that exact piece.
      const code = qr(0, 'M');
      code.addData('SAMA:' + labelProduct.id + (option ? ':' + encodeURIComponent(option.key) : ''));
      code.make();
      return `<div class="qr-label"><b>${esc(labelProduct.name)}</b>${option ? `<span>${esc(option.option)}</span>` : ''}${
        code.createSvgTag({ cellSize: 5, margin: 20, scalable: true })}<span>${dollars(labelProduct.unitCents)}</span></div>`.repeat(copies);
    }).join('');
  }
  const redrawLabels = () => drawLabels().catch(error => notice(error));
  $('#registerLabel').addEventListener('click', () => {
    const product = productById.get(stockItemId);
    if (!product || !isAdmin(actor)) return;
    labelProduct = product;
    const sized = product.variants?.length > 0;
    $('#registerLabelTitle').textContent = 'QR labels · ' + product.name;
    $('#registerLabelHint').textContent = sized
      ? 'Each size and color gets its own label. Scanning it adds that exact piece to the sale.'
      : 'Scanning this label adds the item to the sale.';
    $('#registerLabelRows').innerHTML = (sized ? product.variants : [null]).map((row, index) => {
      const title = row ? row.option : product.name;
      return `<label class="stock-option"><span><b>${esc(title)}</b><small>${row ? row.quantity : product.quantity ?? 0} on hand</small></span>
        <input type="number" inputmode="numeric" min="0" max="200" step="1" value="1" data-label-copies="${index}" aria-label="Labels to print, ${esc(title)}" /></label>`;
    }).join('');
    labelDialog.showModal();
    redrawLabels();
  });
  labelForm.addEventListener('input', redrawLabels);
  labelForm.addEventListener('click', event => {
    const fill = event.target.closest('[data-label-fill]')?.dataset.labelFill;
    if (!fill || !labelProduct) return;
    labelForm.querySelectorAll('[data-label-copies]').forEach(input => {
      const row = labelOption(input.dataset.labelCopies);
      input.value = fill === 'one' ? 1 : fill === 'none' ? 0 : Math.min(200, (row ? row.quantity : labelProduct.quantity) ?? 0);
    });
    redrawLabels();
  });
  labelForm.addEventListener('submit', event => {
    event.preventDefault();
    document.body.classList.add('is-printing-label');
    document.body.classList.toggle('is-label-sheet', labelForm.elements.paper.value === 'sheet');
    window.print();
  });
  const donePrinting = () => document.body.classList.remove('is-printing-label', 'is-label-sheet');
  window.addEventListener('afterprint', donePrinting);
  labelDialog.addEventListener('close', () => { donePrinting(); labelProduct = null; $('#registerLabelPrint').innerHTML = ''; });

  /* ---------------- link a code no item answers to ---------------- */
  const linkDialog = $('#linkDialog'), linkForm = $('#linkForm');
  let linkedCode = '';
  function linkSizes() {
    const rows = productById.get(linkForm.elements.product.value)?.variants || [];
    $('#linkOptionField').hidden = !rows.length;
    linkForm.elements.option.replaceChildren(...rows.map((row, index) => new Option(row.option + (row.code ? ' · replaces ' + row.code : ''), index)));
  }
  $('#registerLinkCode').addEventListener('click', () => {
    if (!unknownCode || !isAdmin(actor)) return;
    linkedCode = unknownCode;
    $('#linkCode').textContent = linkedCode;
    linkForm.elements.product.replaceChildren(new Option('Choose an item', ''),
      ...[...productById.values()].sort((a, b) => a.name.localeCompare(b.name)).map(product => new Option(product.name, product.id)));
    linkSizes();
    linkDialog.showModal();
  });
  linkForm.elements.product.addEventListener('change', linkSizes);
  linkForm.addEventListener('submit', async event => {
    event.preventDefault();
    const product = productById.get(linkForm.elements.product.value);
    if (!product || !isAdmin(actor)) return;
    const option = product.variants?.[linkForm.elements.option.value];
    const simple = /^[a-z0-9][a-z0-9._/-]{0,63}$/i.test(linkedCode);
    let changes;
    if (option) {
      if (!simple) { notice(new Error('A size can only use a code made of letters, numbers, dots, dashes and slashes.')); return; }
      changes = { variantCodes: { [option.key]: linkedCode } };
    } else {
      const free = (simple ? ['serial', 'barcode', 'qrCode'] : ['qrCode']).find(name => !product[name]);
      if (!free) { notice(new Error('This item already has its codes. Open the item to replace one.')); return; }
      changes = { [free]: linkedCode };
    }
    const button = event.submitter;
    button.disabled = true;
    try {
      const data = await server('', 'PATCH', { id: product.id, requestId: crypto.randomUUID(), changes });
      productById.set(data.product.id, data.product);
      linkDialog.close();
      app.toast('Code linked to ' + product.name, 'ok');
      scanToSale([linkedCode]);
    } catch (error) { notice(error); }
    finally { button.disabled = false; }
  });

  /* The PDF is fetched as soon as the invoice opens: phones only allow sharing right after a tap. */
  const sendPdf = $('#registerSendPdf'), sendHint = $('#registerSendHint');
  let invoiceFile = null;
  const invoiceName = sale => 'Sama-Lingerie-Invoice-' + sale.ref + '.pdf';
  const canShareFile = file => { try { return !!navigator.canShare?.({ files: [file] }); } catch { return false; } };
  function sendState(label, hint = '', disabled = false) {
    sendPdf.querySelector('span').textContent = label;
    sendPdf.disabled = disabled;
    sendHint.textContent = hint;
  }
  async function prepareInvoice(sale) {
    sendState('Preparing PDF…', '', true);
    try {
      const response = await app.api('/api/register-receipt/' + encodeURIComponent(sale.id) + '?format=invoice', { timeout: 25000 });
      if (!response.ok) throw new Error('unavailable');
      const file = new File([await response.blob()], invoiceName(sale), { type: 'application/pdf' });
      if (visibleInvoice !== sale) return;
      invoiceFile = file;
      if (canShareFile(file)) sendState('Send PDF on WhatsApp', 'Choose WhatsApp, then the customer. If WhatsApp is not in the list, use Download PDF.');
      else sendState('Save PDF to send', 'This device cannot attach files by itself. Save the PDF, then attach it in the WhatsApp chat.');
    } catch {
      if (visibleInvoice === sale) sendState('Try the PDF again', 'The PDF could not be prepared. Check the connection.');
    }
  }
  sendPdf.addEventListener('click', async () => {
    const sale = visibleInvoice, file = invoiceFile;
    if (!sale) return;
    if (!file) { prepareInvoice(sale); return; }
    if (canShareFile(file)) {
      try { await navigator.share({ files: [file] }); return; }
      // Closing the share sheet is a choice, not a problem.
      catch (error) { if (error.name === 'AbortError') return; }
    }
    const url = URL.createObjectURL(file), save = document.createElement('a');
    save.href = url; save.download = file.name; save.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    sendHint.textContent = 'PDF saved. Open the customer’s WhatsApp chat and attach it.';
  });

  function showInvoice(sale) {
    visibleInvoice = sale;
    const image = line => line.img ? `<img src="${esc(line.img)}" alt="">` : '<span class="register-line__placeholder"></span>';
    $('#registerInvoiceTitle').textContent = 'Sama Lingerie receipt';
    $('#registerInvoiceBody').innerHTML = `
      <p class="hint">${esc(date(sale.createdAt))} · Served by ${esc(sale.attendant || 'Sama Lingerie')}${sale.rate ? ' · $1 = ' + esc(money.lbp(sale.rate)) : ''}</p>
      ${sale.lines.map(line => `<div class="register-sold-line">${image(line)}<div class="register-sold-line__info">
        <b>${esc(line.name)}</b>${line.option ? `<span>${esc(line.option)}</span>` : ''}<small>${line.qty} × ${dollars(line.unitCents)}${line.discountCents ? ' · Discount ' + dollars(line.discountCents) : ''}${line.returned ? ` · ${line.returned} returned` : ''}</small>
      </div><b>${dollars(line.totalCents)}</b></div>`).join('')}
      <dl class="register-amounts">${[
        ...(sale.rate ? [['Total in LBP', money.lbp(money.lbpDue(sale.totalCents, sale.rate))]] : []),
        ...(sale.cashCents || !sale.cashLbp ? [['Cash received', dollars(sale.cashCents)]] : []),
        ...(sale.cashLbp ? [['Received in LBP', money.lbp(sale.cashLbp)]] : []),
        ['Change', sale.changeIn === 'lbp' ? money.lbp(sale.changeLbp) : dollars(sale.changeCents)],
        ['Total paid', dollars(sale.totalCents)], ...(sale.refundCents ? [['Refunded', dollars(-sale.refundCents)]] : [])]
        .map(([label, value]) => `<div><dt>${label}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>
      ${(sale.returns || []).map(entry => `<p class="hint">${esc(date(entry.createdAt))} · ${esc(entry.by)} recorded a return: ${entry.lines.map(line => `${line.qty} × ${esc(line.name)}${line.option ? ` (${esc(line.option)})` : ''}`).join(', ')} · ${dollars(entry.refundCents)} given back${entry.lines.some(line => line.restocked) ? ' · back in stock' : ''}${entry.reason ? ` · ${esc(entry.reason)}` : ''}</p>`).join('')}`;
    $('#registerReturn').hidden = sale.waiting || !isAdmin(actor) || !sale.lines.some(line => line.qty > (line.returned || 0));
    if (sale.waiting || sale.offline) $('#registerInvoiceBody').insertAdjacentHTML('beforeend', `<p class="hint">${sale.waiting
      ? 'Receipt ' + esc(sale.ref) + ' is saved on this device. Printing, PDF and WhatsApp work after it syncs.'
      : 'Sold without internet.' + (sale.review || []).map(note => ' <b>Check:</b> ' + esc(note)).join('')}</p>`);
    $('#registerInvoiceLinks').hidden = $('#registerSend').hidden = !!sale.waiting;
    const link = '/api/register-receipt/' + encodeURIComponent(sale.id);
    $('#registerInvoiceLinks').innerHTML = `
      <a class="btn btn--soft btn--sm" href="${link}?format=print" target="_blank" rel="noopener">Print receipt</a>
      <a class="btn btn--soft btn--sm" href="${link}?format=invoice" download="${esc(invoiceName(sale))}">Download PDF</a>
      <a class="btn btn--soft btn--sm" href="${link}?format=txt">Download TXT</a>`;
    $('#registerShare').reset();
    $('#registerSend details').open = false;
    invoiceFile = null;
    if (!sale.waiting) prepareInvoice(sale);
    $('#registerWhatsApp').hidden = true;
    $('#registerWhatsApp').removeAttribute('href');
    if (!invoiceDialog.open) invoiceDialog.showModal();
  }
  $('#registerReturn').addEventListener('click', () => {
    const sale = visibleInvoice;
    if (!sale || !isAdmin(actor)) return;
    window.SamaReturns.open('Return items', sale.lines.map((line, index) => ({
      index, label: line.name + (line.option ? ' · ' + line.option : ''), qty: line.qty, returned: line.returned || 0, totalCents: line.totalCents
    })), '', async payload => {
      const result = await server('', 'POST', { ...payload, id: sale.id });
      app.toast('Return recorded.', 'ok');
      if (visibleInvoice?.id === sale.id) showInvoice(result.sale);
      app.refreshStock();
      if (activeView === 'register-sales') loadHistory(historyPage);
    });
  });
  function phoneDigits(value) {
    const raw = value.trim().replace(/[٠-٩۰-۹]/g, char => '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹'.indexOf(char) % 10);
    if (!/^(?:\+|00)?[\d\s().-]+$/.test(raw)) return null;
    let digits = raw.replace(/\D/g, '');
    if (raw.startsWith('00')) digits = digits.slice(2);
    else if (!raw.startsWith('+') && /^(?:0\d{6,7}|\d{7,8})$/.test(digits)) digits = '961' + digits.replace(/^0/, '');
    return /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
  }
  $('#registerPhone').addEventListener('input', () => { $('#registerWhatsApp').hidden = true; });
  $('#registerShare').addEventListener('submit', async event => {
    event.preventDefault();
    if (!visibleInvoice) return;
    const phone = phoneDigits($('#registerPhone').value);
    if (!phone) { notice(new Error('Enter a valid phone number with its country code.')); return; }
    const button = event.submitter;
    const sale = visibleInvoice;
    if (button) button.disabled = true;
    try {
      const { link } = await server('', 'POST', { action: 'share', id: sale.id });
      if (visibleInvoice?.id !== sale.id || !invoiceDialog.open || phoneDigits($('#registerPhone').value) !== phone) return;
      const message = [
        '*Sama Lingerie*',
        'Thank you for shopping with us! Here is your invoice (PDF):\n' + link + '?format=invoice'
      ].join('\n\n');
      const send = $('#registerWhatsApp');
      send.href = 'https://wa.me/' + phone + '?text=' + encodeURIComponent(message);
      send.hidden = false; send.focus();
    } catch (error) { notice(error); }
    finally { if (button) button.disabled = false; }
  });
  invoiceDialog.addEventListener('close', () => {
    visibleInvoice = null; invoiceFile = null;
    $('#registerPhone').value = '';
    $('#registerWhatsApp').removeAttribute('href');
  });

  function setPeriod(today) {
    if (reportDay === today) return;
    // After midnight, a report still showing "today" moves to the new day. A date someone chose stays.
    if (reportDay && $('#registerDay').value !== reportDay) { reportDay = today; return; }
    reportDay = today;
    $('#registerDay').value = today;
    $('#registerMonth').value = today.slice(0, 7);
    $('#registerYear').value = today.slice(0, 4);
  }
  function chosenPeriod() {
    const type = $('#registerPeriodType').value;
    const value = $('#register' + ({day:'Day',month:'Month',year:'Year'}[type] || 'Day')).value;
    return { type, value };
  }
  const refundNote = total => total.refundCents ? ' after ' + dollars(total.refundCents) + ' refunded' : '';
  function statsCard(label, value, count, note = '') {
    return `<div class="register-stat"><span>${esc(label)}</span><b>${esc(value)}</b>${count === undefined ? '' : `<span>${count} paid sale${count === 1 ? '' : 's'}${note}</span>`}</div>`;
  }
  function renderReport(report, month, period, total, taken) {
    $('#registerReportTotals').innerHTML =
      statsCard('All cashiers today', dollars(report.today.cents), report.today.count, refundNote(report.today)) +
      statsCard('All sales in ' + period.slice(0,4), dollars(report.year.cents), report.year.count, refundNote(report.year)) +
      statsCard('Selected period', dollars(total.cents), total.count, refundNote(total)) +
      (taken ? `<div class="register-stat"><span>Cash taken · selected period</span><b>${esc(dollars(taken.usdCents) + (taken.lbp ? ' + ' + money.lbp(taken.lbp) : ''))}</b><span>After change given${total.refundCents ? ', before refunds' : ''}</span></div>` : '') +
      statsCard('Best seller · ' + month, report.best ? report.best.name + ' · ' + report.best.qty + ' units' : 'No paid sales');
    $('#registerMonths').innerHTML = `<table><thead><tr><th>Month</th><th>Sales</th><th>Total</th><th>Best selling item</th></tr></thead><tbody>
      ${report.months.map(row => `<tr><td>${esc(row.month)}</td><td>${row.count}</td><td>${dollars(row.cents)}</td><td>${row.best ? esc(row.best.name) + ' · ' + row.best.qty : '—'}</td></tr>`).join('')}
    </tbody></table>`;
    $('#registerDrafts').innerHTML = report.drafts.length ? `<ul>${report.drafts.map(draft =>
      `<li>${esc(draft.cashier)} · ${draft.units} units · ${esc(date(draft.updatedAt))}</li>`
    ).join('')}</ul>` : '<p class="hint">No open orders at the counter.</p>';
  }
  let historyRequest = 0, historyLoading = false, shownInvoices = '';
  /** `quiet`: a repeat in the background, without messages. */
  async function loadHistory(page, quiet = false) {
    if (!actor || (quiet && historyLoading)) return;
    const state = generation, request = ++historyRequest;
    historyLoading = true;
    const list = $('#registerHistory');
    if (!list.children.length) list.innerHTML = '<p class="hint">Loading invoices…</p>';
    try {
      const today = beirutToday();
      if (!summary || summary.day !== today) {
        const data = await server('?view=summary');
        if (state !== generation || request !== historyRequest) return;
        summary = data.summary;
      }
      setPeriod(summary.day);
      const admin = isAdmin(actor);
      const selection = admin ? chosenPeriod() : { type: 'day', value: summary.day };
      if (!selection.value) throw new Error('Choose a reporting date.');
      const month = selection.type !== 'year' ? selection.value.slice(0,7) :
        selection.value + '-' + summary.day.slice(5,7);
      const query = new URLSearchParams({ view:'history', period:selection.value, month, page:String(page) });
      const data = await server('?' + query);
      if (state !== generation || request !== historyRequest) return;
      summary = data.summary;
      historyPage = page; renderTotals();
      $('#registerHistoryTitle').textContent = admin ? 'Invoices · ' + selection.value : 'My invoices today';
      const html = data.invoices.length ? data.invoices.map(sale => `
        <button type="button" data-register-invoice="${esc(sale.id)}"><span><b>${esc(sale.ref)}</b>
          <small>${esc(date(sale.createdAt))} · ${esc(sale.cashier)} · ${sale.units} units${sale.returned ? ' · ' + (sale.refundCents ? dollars(sale.refundCents) + ' refunded' : 'items returned') : ''}${sale.offline ? ' · sold offline' : ''}${sale.review ? ' · <b>check this sale</b>' : ''}</small></span><b>${dollars(sale.totalCents)}</b></button>
      `).join('') : '<p class="hint">No paid sales for this period.</p>';
      // Leave an unchanged list alone, so a background refresh never moves the screen.
      if (shownInvoices !== html || !quiet) list.innerHTML = shownInvoices = html;
      $('#registerHistoryPages').hidden = data.count <= 30;
      $('#registerPage').textContent = 'Page ' + page + ' of ' + Math.max(1, Math.ceil(data.count / 30));
      $('#registerPrevious').disabled = page <= 1;
      $('#registerNext').disabled = page * 30 >= data.count;
      if (data.report) renderReport(data.report, month, selection.value, data.total, data.taken);
    } catch (error) {
      if (state !== generation || request !== historyRequest || quiet) return;
      if (!list.querySelector('[data-register-invoice]')) list.innerHTML = '<p class="hint">Could not load the invoices. Trying again shortly.</p>';
      notice(error);
    } finally { if (request === historyRequest) historyLoading = false; }
  }
  $('#registerPeriodType').addEventListener('change', () => {
    const kind = chosenPeriod().type;
    for (const [name, input] of [['day','Day'],['month','Month'],['year','Year']]) {
      const field = $('#register' + input);
      field.disabled = kind !== name;
      field.closest('label').hidden = field.disabled;
    }
  });
  $('#registerPeriod').addEventListener('submit', event => { event.preventDefault(); loadHistory(1); });
  $('#registerHistoryRefresh').addEventListener('click', () => loadHistory(1));
  $('#registerPrevious').addEventListener('click', () => loadHistory(historyPage - 1));
  $('#registerNext').addEventListener('click', () => loadHistory(historyPage + 1));
  $('#registerHistory').addEventListener('click', async event => {
    const id = event.target.closest('[data-register-invoice]')?.dataset.registerInvoice;
    if (!id) return;
    try { const { sale } = await server('?view=invoice&id=' + encodeURIComponent(id)); showInvoice(sale); }
    catch (error) { notice(error); }
  });

  async function pollAlerts() {
    if (!isAdmin(actor)) return;
    const state = generation;
    try {
      const { alerts } = await server('?view=alerts');
      if (state !== generation) return;
      let seen;
      try { seen = new Set(JSON.parse(localStorage.getItem('sama-discount-alerts-' + actor.staffId) || '[]')); }
      catch { seen = new Set(); }
      const arrivals = alerts.filter(alert => !knownAlerts?.has(alert.id) && !seen.has(alert.id));
      if (arrivals.length) {
        app.orderSound();
        const text = arrivals.length === 1
          ? arrivals[0].cashier + ' gave a ' + dollars(arrivals[0].discountCents) + ' discount.'
          : arrivals.length + ' employee discounts recorded.';
        app.toast(text);
      }
      knownAlerts = new Set(alerts.map(alert => alert.id));
      badgeAlerts = alerts.filter(alert => !seen.has(alert.id)).length;
      $('#discountBadge').hidden = !badgeAlerts;
      $('#discountBadge').textContent = badgeAlerts;
      $('#discountAlertCount').textContent = badgeAlerts ? '· ' + badgeAlerts + ' new' : '';
      $('#discountAlertList').innerHTML = alerts.length ? `<ul>${alerts.map(alert =>
        `<li>${esc(alert.cashier)} · ${dollars(alert.discountCents)} off · ${esc(alert.ref)} · ${esc(date(alert.createdAt))}</li>`
      ).join('')}</ul>` : '<p class="hint">No employee discounts recorded.</p>';
    } catch (error) { if (error.message !== 'unauthorized') return; }
  }
  $('#discountAlerts').addEventListener('toggle', event => {
    if (!event.target.open || !knownAlerts || !isAdmin(actor)) return;
    try { localStorage.setItem('sama-discount-alerts-' + actor.staffId, JSON.stringify([...knownAlerts])); } catch {}
    $('#discountBadge').hidden = true;
    $('#discountAlertCount').textContent = '';
  });

  document.addEventListener('visibilitychange', refreshVisible);
  window.SamaRegister = { setup, reset, show, waiting: () => waiting().length, reload: () => { if (actor && productById.size) loadRegister(); }, get active() { return installed(); } };
})();
