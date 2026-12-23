/* One return form for store sales and delivered online orders. */
(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));
  const dollars = cents => '$' + (cents / 100).toFixed(2);
  const dialog = $('#returnDialog'), form = $('#returnForm'), rows = $('#returnRows');
  let lines = [], submit = null, attempt = null, touched = false;

  // The same rounding as the server, so single returns always add up to the amount paid.
  const value = (line, qty) => Math.round(line.totalCents * (line.returned + qty) / line.qty) - Math.round(line.totalCents * line.returned / line.qty);
  const chosen = () => [...rows.querySelectorAll('[data-return]')].map(input => ({ line: lines[input.dataset.return], qty: Number(input.value || 0), input }));
  const maximum = () => chosen().reduce((total, { line, qty }) => total + (qty > 0 ? value(line, qty) : 0), 0);

  function amounts() {
    const most = maximum();
    if (!touched) form.elements.refund.value = (most / 100).toFixed(2);
    $('#returnMaximum').textContent = 'Paid for these items: ' + dollars(most) + '. Enter 0 for an exchange without money back.';
  }
  function fail(message) { $('#returnError').textContent = message; $('#returnError').hidden = false; }

  /** `items`: { index, label, qty, returned, totalCents }. `send(payload)` must reject with an Error on failure. */
  function open(title, items, note, send) {
    lines = items.filter(item => item.qty > item.returned);
    submit = send; attempt = null; touched = false;
    form.reset();
    $('#returnTitle').textContent = title;
    $('#returnError').hidden = true;
    rows.innerHTML = (note ? `<p class="hint">${esc(note)}</p>` : '') + lines.map((line, index) => `
      <label class="stock-option"><span><b>${esc(line.label)}</b><small>Bought ${line.qty}${line.returned ? ` · ${line.returned} already returned` : ''}</small></span>
        <input type="number" inputmode="numeric" min="0" max="${line.qty - line.returned}" step="1" value="${lines.length === 1 && line.qty - line.returned === 1 ? 1 : 0}" data-return="${index}" aria-label="Units returned, ${esc(line.label)}" />
      </label>`).join('');
    amounts();
    dialog.showModal();
  }

  rows.addEventListener('input', () => { touched = false; amounts(); });
  form.elements.refund.addEventListener('input', () => { touched = true; });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const picked = chosen();
    if (picked.some(({ input }) => !input.checkValidity())) { fail('Check how many units are coming back.'); return; }
    const returned = picked.filter(({ qty }) => qty > 0).map(({ line, qty }) => ({ index: line.index, qty }));
    const refundCents = Math.round(Number(form.elements.refund.value) * 100);
    if (!returned.length) { fail('Choose at least one item.'); return; }
    if (!Number.isSafeInteger(refundCents) || refundCents < 0 || refundCents > maximum()) { fail('The refund cannot be more than was paid for these items.'); return; }
    const payload = { lines: returned, refundCents, restock: form.elements.restock.checked, reason: form.elements.reason.value.trim() };
    const key = JSON.stringify(payload);
    if (attempt?.key !== key) attempt = { key, id: crypto.randomUUID() };
    const button = event.submitter;
    button.disabled = true;
    try { await submit({ action: 'return', requestId: attempt.id, ...payload }); dialog.close(); }
    catch (error) { if (error.message !== 'unauthorized') fail(error.message); }
    finally { button.disabled = false; }
  });

  window.SamaReturns = { open, close: () => { if (dialog.open) dialog.close(); } };
})();
