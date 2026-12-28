import { identity } from '../lib/api.mjs';
import { getCatalog } from '../lib/db.mjs';
import { invoiceFilename, invoicePDF } from '../lib/register-invoice.mjs';
import { getSale, mayViewSale } from '../lib/register.mjs';
import { saleId, authorizedToken, saleIdFromReceiptCode } from '../lib/receipt-access.mjs';
import { paperWidth, receiptFilename, receiptHTML, receiptPDF, receiptPrintHTML, receiptText } from '../lib/register-receipts.mjs';

const safeHeaders = {
  'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex, nofollow',
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' https:; script-src 'self'; base-uri 'none'; frame-ancestors 'none'"
};
const missing = () => new Response('Receipt not found or the link has expired.', { status: 404, headers: safeHeaders });

export default async function receipt(req, context) {
  if (req.method !== 'GET') return new Response(null, { status: 405, headers: safeHeaders });
  const url = new URL(req.url);
  try {
    const { code } = context.params;
    const id = code ? await saleIdFromReceiptCode(code) : context.params.id;
    const token = url.searchParams.get('t');
    const format = url.searchParams.get('format') || 'html';
    if (!saleId(id) || !['html', 'print', 'pdf', 'invoice', 'txt'].includes(format) || (code && format === 'txt')) return missing();
    const shared = format !== 'txt' && (Boolean(code) || await authorizedToken(id, token));
    const actor = shared ? null : await identity(req);
    if (!shared && !actor) return missing();
    const sale = await getSale(id);
    if (!sale || (!shared && !mayViewSale(sale, actor))) return missing();
    const paper = paperWidth(url.searchParams.get('paper'));
    const filename = receiptFilename(sale);
    if (format === 'txt') {
      return new Response(receiptText(sale, url.origin), { headers: {
        ...safeHeaders, 'content-type':'text/plain; charset=utf-8', 'content-disposition': 'attachment; filename="' + filename + '.txt"'
      } });
    }
    if (format === 'invoice') {
      // An unreachable catalogue only leaves the contact line out.
      const contact = await getCatalog().then((catalog) => catalog?.about?.contact || { whatsapp: '96176910051', instagram: 'sama_lingerie.lb' }).catch(() => ({}));
      return new Response(await invoicePDF(sale, contact), { headers: {
        ...safeHeaders, 'content-type':'application/pdf', 'content-disposition': 'inline; filename="' + invoiceFilename(sale) + '.pdf"'
      } });
    }
    if (format === 'pdf') {
      return new Response(await receiptPDF(sale, paper), { headers: {
        ...safeHeaders, 'content-type':'application/pdf', 'content-disposition': 'attachment; filename="' + filename + '.pdf"'
      } });
    }
    function href(kind, width = paper) {
      const target = new URL(url.pathname, url.origin);
      if (!code && shared) target.searchParams.set('t', token);
      if (kind !== 'html') target.searchParams.set('format', kind);
      if (width === 58) target.searchParams.set('paper', '58');
      return target.pathname + target.search;
    }
    const links = { receipt: href('html'), print: href('print'), pdf: href('pdf'), invoice: href('invoice'), paper: width => href(format, width) };
    const render = format === 'print' ? receiptPrintHTML : receiptHTML;
    return new Response(render(sale, url.origin, links, paper), { headers: {
      ...safeHeaders, 'content-type':'text/html; charset=utf-8'
    } });
  } catch (error) {
    console.error('Register receipt failed', error?.name);
    return new Response('Receipt is temporarily unavailable.', { status: 503, headers: safeHeaders });
  }
}

export const config = { path: ['/api/register-receipt/:id', '/r/:code'] };
