/* Stock by size and color, and low-stock alerts. Opened from the Stock screen and the store register. */
(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));
  const dialog = $('#stockOptions'), form = $('#stockOptionsForm'), rows = $('#stockOptionsRows');
  let app, product = null, attempt = null, known = null, timer = null;

  const label = row => [row.size, row.colorName].filter(Boolean).join(' / ') || 'One size';
  const mode = () => form.elements.mode.value;

  function setup(adapter) { app = adapter; }

  function draw() {
    const adding = mode() === 'add';
    rows.innerHTML = product.variants.map((row, index) => `
      <label class="stock-option${row.listed ? '' : ' is-old'}">
        <span><b>${esc(label(row))}</b><small>${product.byVariant ? `${row.quantity} on hand · ${row.available} available` : 'Not counted yet'}${row.listed ? '' : ' · no longer offered'}</small></span>
        <input type="number" inputmode="numeric" min="0" max="1000000" step="1" data-option="${index}" aria-label="${adding ? 'Units to add' : 'Counted units'}, ${esc(label(row))}"
          ${adding ? 'placeholder="+0"' : `value="${product.byVariant ? row.quantity : ''}" placeholder="0"`} />
      </label>`).join('');
    total();
  }
  function values() {
    return [...rows.querySelectorAll('[data-option]')].map(input => ({ input, row: product.variants[input.dataset.option], value: input.value === '' ? 0 : Number(input.value) }));
  }
  function total() {
    const sum = values().reduce((units, { value }) => units + (Number.isFinite(value) ? value : 0), 0);
    $('#stockOptionsTotal').textContent = mode() === 'add'
      ? `${sum} to add · ${product.quantity + sum} on hand after saving`
      : `${sum} counted${product.quantity === null ? '' : ` · ${product.quantity} on hand now`}`;
  }

  function open(item) {
    if (!item) return;
    if (!item.variants) {
      app.toast(item.optionCount > 1 ? 'This product has too many size and color combinations to count one by one.' : 'Add more than one size or color to this product first.', 'bad');
      return;
    }
    product = item; attempt = null;
    $('#stockOptionsTitle').textContent = item.en;
    $('#stockOptionsIntro').textContent = item.byVariant
      ? 'Add new units, or correct the count if the shelf shows a different number.'
      : 'Count how many you have of each size and color. After you save, the shop only sells what is really there.';
    form.elements.mode.value = item.byVariant ? 'add' : 'counts';
    $('#stockOptionsMode').hidden = $('#stockOptionsSingle').hidden = !item.byVariant;
    $('#stockOptionsError').hidden = true;
    draw();
    if (!dialog.open) dialog.showModal();
  }

  function fail(message) {
    $('#stockOptionsError').textContent = message;
    $('#stockOptionsError').hidden = false;
  }
  async function send(payload, button) {
    const key = JSON.stringify(payload);
    if (attempt?.key !== key) attempt = { key, id: crypto.randomUUID() };
    button.disabled = true;
    try {
      const response = await app.api('/api/inventory', {
        method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...payload, requestId: attempt.id })
      });
      const data = await response.json();
      if (!response.ok) {
        if (data.code === 'changed') app.refresh();
        throw new Error(data.error || 'Could not save stock');
      }
      attempt = null;
      dialog.close();
      app.toast('Stock saved', 'ok');
      app.saved(data.product);
    } catch (error) { if (error.message !== 'unauthorized') fail(error.message); }
    finally { button.disabled = false; }
  }

  form.addEventListener('change', event => { if (event.target.name === 'mode') draw(); });
  form.addEventListener('input', total);
  form.addEventListener('submit', event => {
    event.preventDefault();
    const entries = values();
    if (entries.some(({ input, value }) => !input.checkValidity() || !Number.isSafeInteger(value) || value < 0)) { fail('Enter whole numbers only.'); return; }
    if (mode() === 'add') {
      const add = Object.fromEntries(entries.filter(({ value }) => value > 0).map(({ row, value }) => [row.key, value]));
      if (!Object.keys(add).length) { fail('Enter how many units to add.'); return; }
      send({ id: product.id, addCounts: add }, event.submitter);
    } else {
      send({ id: product.id, expected: product.quantity, counts: Object.fromEntries(entries.map(({ row, value }) => [row.key, value])) }, event.submitter);
    }
  });
  $('#stockOptionsSingle').addEventListener('click', event => {
    if (!confirm('Stop counting sizes and colors for this product? The total stays, but the count of each size is removed.')) return;
    send({ id: product.id, single: true }, event.currentTarget);
  });

  /* ---------------- low stock ---------------- */
  /** Compare with the previous check so each product announces itself once. */
  function check(products) {
    const low = products.filter(item => item.low?.length);
    const current = new Set(low.flatMap(item => item.low.map(row => item.id + '|' + row.option + (row.available ? '' : '|0'))));
    const fresh = known ? low.filter(item => item.low.some(row => !known.has(item.id + '|' + row.option + (row.available ? '' : '|0')))) : [];
    const badge = $('#stockBadge');
    badge.textContent = low.length;
    badge.hidden = !low.length;
    if (!known && low.length) app.toast(low.length === 1 ? `Low stock: ${low[0].en}` : `${low.length} products are low on stock`);
    if (fresh.length) {
      app.sound();
      app.toast(fresh.length === 1 ? `Low stock: ${fresh[0].en}` : `${fresh.length} more products are low on stock`);
    }
    known = current;
  }
  function start(refresh) {
    stop(); refresh();
    timer = setInterval(() => { if (!document.hidden) refresh(); }, 300000);
  }
  function stop() { clearInterval(timer); timer = null; known = null; $('#stockBadge').hidden = true; if (dialog.open) dialog.close(); }

  window.SamaStock = { setup, open, check, start, stop, label };
})();
