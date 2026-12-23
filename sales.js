/* Order amounts, collection destinations and printable invoices shared by the store and admin. */
((root, factory) => {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SamaSales = factory();
})(globalThis, () => {
  'use strict';

  const SAIDA_FREE_ABOVE = 4000;
  const MAX_CENTS = 9999999999;
  const zones = ['saida', 'lebanon'];
  const collectionCards = {
    'intro-pajamas': { text: 'intro.pajamas.title', category: 'pajamas' },
    'intro-lingerie': { text: 'intro.lingerie.title', category: 'lingerie' },
    'intro-bridal': { text: 'intro.bridal.title', category: '' },
    'collection-pajamas': { text: 'col.1', category: 'pajamas' },
    'collection-lingerie': { text: 'col.2', category: 'lingerie' },
    'collection-lounge': { text: 'col.3', category: 'lounge' },
    'collection-robes': { text: 'col.4', category: 'robes' },
    'collection-bridal': { text: 'col.5', category: 'bridal' },
    'collection-extras': { text: 'col.6', category: 'extras' }
  };
  const isCents = (value) => Number.isSafeInteger(value) && value >= 0 && value <= MAX_CENTS;
  const toCents = (value) => Math.round(Number(value) * 100);
  const money = (cents) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;
  // Lebanese pounds at the store checkout. Amounts move in 1,000-pound steps, the smallest note in everyday use:
  // what the customer owes rounds up, change rounds down, so the till never comes up short.
  const validRate = (value) => Number.isSafeInteger(value) && value >= 1000 && value <= 10000000;
  const lbpDue = (cents, rate) => Math.ceil(cents * rate / 100000) * 1000;
  const lbpChange = (cents, rate) => Math.floor(cents * rate / 100000) * 1000;
  /** What a pound amount is worth, in cents. */
  const lbpValue = (pounds, rate) => Math.floor(pounds * 100 / rate);
  const lbp = (pounds) => 'LBP ' + Number(pounds).toLocaleString('en-US');
  /** How a scanned code is compared: case does not matter, and a barcode may gain or lose leading zeros between scanners. */
  const scanKey = (code) => {
    const text = String(code ?? '').trim().toLowerCase();
    return /^\d+$/.test(text) ? text.replace(/^0+(?=\d)/, '') : text;
  };
  const subtotalOf = (lines) => lines.reduce((total, line) => total + (toCents(line.price) * Number(line.qty)), 0);

  function quote(subtotalCents, standardFeeCents, zone) {
    const deliveryFeeCents = zone === 'saida' && subtotalCents > SAIDA_FREE_ABOVE
      ? 0 : isCents(standardFeeCents) ? standardFeeCents : null;
    return { subtotalCents, deliveryFeeCents, totalCents: subtotalCents + (deliveryFeeCents ?? 0) };
  }

  function storedOrder(order) {
    const snapshot = order.items;
    if (Array.isArray(snapshot)) {
      return { ...order, subtotalCents: toCents(order.total), deliveryFeeCents: null, deliveryZone: '', totalCents: toCents(order.total) };
    }
    return {
      ...order, items: snapshot.lines, subtotalCents: snapshot.subtotalCents,
      deliveryFeeCents: snapshot.deliveryFeeCents, deliveryZone: snapshot.deliveryZone,
      totalCents: toCents(order.total)
    };
  }

  const labels = {
    en: {
      title: 'Order invoice', order: 'Order number', name: 'Customer', address: 'Delivery address',
      items: 'Items', subtotal: 'Subtotal', fee: 'Delivery fee', total: 'Total due', refunded: 'Refunded',
      beforeDelivery: 'Total before delivery', pending: 'To be confirmed', method: 'Payment on delivery'
    },
    ar: {
      title: 'فاتورة الطلب', order: 'رقم الطلب', name: 'العميلة', address: 'عنوان التوصيل',
      items: 'القطع', subtotal: 'المجموع الفرعي', fee: 'رسوم التوصيل', total: 'المجموع المستحق', refunded: 'المبلغ المُعاد',
      beforeDelivery: 'المجموع قبل التوصيل', pending: 'بانتظار التأكيد', method: 'الدفع عند الاستلام'
    }
  };

  function priceLines(order, language) {
    const t = labels[language] || labels.en;
    const refund = (order.returns || []).reduce((total, entry) => total + entry.refundCents, 0);
    return [
      [t.subtotal, money(order.subtotalCents)],
      [t.fee, order.deliveryFeeCents === null ? t.pending : money(order.deliveryFeeCents)],
      [order.deliveryFeeCents === null ? t.beforeDelivery : t.total, money(order.totalCents)],
      ...(refund ? [[t.refunded, '−' + money(refund)]] : [])
    ];
  }

  function downloadInvoice(order) {
    const language = order.lang === 'ar' ? 'ar' : 'en';
    const t = labels[language];
    const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
    const rows = order.items.map((item) => {
      const name = item[`name_${language}`] || item.name_en || item.id;
      const color = item[`color_${language}`] || item.color_en || item.color;
      const variant = [item.size, color].filter(Boolean).join(' · ');
      return `<tr><td><b>${esc(name)}</b>${variant ? `<small>${esc(variant)}</small>` : ''}</td><td>${esc(item.qty)}</td><td dir="ltr">${money(toCents(item.price) * item.qty)}</td></tr>`;
    }).join('');
    const summary = priceLines(order, language).map(([label, value]) => `<tr><th scope="row">${esc(label)}</th><td>${esc(value)}</td></tr>`).join('');
    const issueDate = new Date(order.created_at);
    const date = Number.isNaN(issueDate.getTime()) ? '' : issueDate.toLocaleString(language === 'ar' ? 'ar-LB' : 'en-LB');
    const html = `<!doctype html><html lang="${language}" dir="${language === 'ar' ? 'rtl' : 'ltr'}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(t.title)} · ${esc(order.ref)}</title><style>
      *{box-sizing:border-box}body{margin:0;padding:1rem;background:#fff8ee;color:#28221d;font:16px/1.5 system-ui,sans-serif}
      main{max-width:44rem;margin:auto;padding:clamp(1rem,5vw,2.6rem);background:#fff;border-block-start:8px solid #ffc466;border-radius:1rem}
      h1{margin:.4rem 0}header p{margin:.3rem 0}.brand{font-weight:800}small{display:block;color:#60564c}
      table{width:100%;border-collapse:collapse;margin:1.25rem 0;text-align:start}td,th{padding:.55rem .3rem;border-bottom:1px solid #e6ddd3;text-align:start;overflow-wrap:anywhere}
      td:last-child{text-align:end;white-space:nowrap}.summary tr:last-child{font-size:1.15rem;font-weight:800}
      @media print{body{background:white;padding:0}main{max-width:none;padding:.6cm}}
      </style><main><header><div class="brand">Sama Lingerie</div><h1>${esc(t.title)}</h1><p><b>${esc(t.order)}</b> <bdi>${esc(order.ref)}</b></p><small>${esc(date)}</small></header>
      <p><b>${esc(t.name)}</b> ${esc(order.name)}<br><b>${esc(t.address)}</b> ${esc(order.address)}</p>
      <table aria-label="${esc(t.items)}"><tbody>${rows}</tbody></table><table class="summary"><tbody>${summary}</tbody></table>
      <p>${esc(t.method)}</p></main></html>`;
    const link = document.createElement('a');
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    link.href = url;
    link.download = `Sama-invoice-${String(order.ref).replace(/[^a-z0-9-]/gi, '')}.html`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  return { isCents, toCents, money, subtotalOf, quote, storedOrder, zones, collectionCards, priceLines, downloadInvoice, SAIDA_FREE_ABOVE,
    scanKey, validRate, lbpDue, lbpChange, lbpValue, lbp };
});
