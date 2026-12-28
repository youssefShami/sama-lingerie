import { readFile } from 'node:fs/promises';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { receiptAttendant } from './register.mjs';
import { imageURL } from './validation.mjs';
import Sales from '../../sales.js';

const brand = 'Sama Lingerie';
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, char => (
  { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char]
));
export const money = (cents) => '$' + (cents / 100).toFixed(2);
export const date = (sale) => new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Beirut', dateStyle: 'medium', timeStyle: 'short'
}).format(new Date(sale.createdAt));
const photo = (image, origin) => imageURL(image) ? new URL(image, origin).href : '';
export const lineName = (line) => line.name + (line.option ? ' · ' + line.option : '');
const refundOf = (sale) => (sale.returns || []).reduce((total, entry) => total + entry.refundCents, 0);
const lineDetail = (line) => line.qty + ' × ' + money(line.unitCents);
export const amounts = (sale) => [
  ['Subtotal', money(sale.subtotalCents)],
  ...(sale.discountCents ? [['Discount', '−' + money(sale.discountCents)]] : []),
  ...(sale.rate ? [['Total in LBP', Sales.lbp(Sales.lbpDue(sale.totalCents, sale.rate))], ['Rate', '$1 = ' + Sales.lbp(sale.rate)]] : []),
  ...(sale.cashCents || !sale.cashLbp ? [['Cash received', money(sale.cashCents)]] : []),
  ...(sale.cashLbp ? [['Received in LBP', Sales.lbp(sale.cashLbp)]] : []),
  ['Change', sale.changeIn === 'lbp' ? Sales.lbp(sale.changeLbp) : money(sale.changeCents)],
  ...(refundOf(sale) ? [['Refunded', '−' + money(refundOf(sale))]] : [])
];
export const totalPaid = (sale) => ['Total paid', money(sale.totalCents)];

export const paperWidth = (value) => Number(value) === 58 ? 58 : 80;
export const receiptFilename = (sale) => 'sama-receipt-' + sale.day + '-' + new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Beirut', timeStyle: 'medium', hourCycle: 'h23'
}).format(new Date(sale.createdAt)).replaceAll(':', '');

export function receiptText(sale, origin) {
  return [
    brand, 'In-store receipt', date(sale), 'Served by: ' + receiptAttendant(sale), '',
    ...sale.lines.map(line => [
      lineName(line) + ' · ' + lineDetail(line) + ' = ' + money(line.totalCents),
      line.discountCents ? '  Discount: ' + money(line.discountCents) : '',
      photo(line.img, origin) ? '  Item photo: ' + photo(line.img, origin) : ''
    ].filter(Boolean).join('\n')),
    '', ...[...amounts(sale), totalPaid(sale)].map(([label, value]) => label + ': ' + value), ''
  ].join('\n');
}

function lineRows(sale, origin, includePhotos) {
  return sale.lines.map(line => {
    const src = includePhotos ? photo(line.img, origin) : '';
    return `<li>${src ? `<img src="${esc(src)}" alt="" width="52" height="58">` : ''}
      <div class="item"><strong dir="auto">${esc(lineName(line))}</strong>
      <div class="line-detail"><small>${lineDetail(line)}</small><b dir="ltr">${money(line.totalCents)}</b></div>
      ${line.discountCents ? `<small>Discount ${money(line.discountCents)}</small>` : ''}</div></li>`;
  }).join('');
}

function amountRows(sale) {
  return [...amounts(sale), totalPaid(sale)].map(([label, amount], index, rows) =>
    `<div class="${index === rows.length - 1 ? 'grand-total' : 'amount-row'}"><dt>${esc(label)}</dt><dd dir="ltr">${esc(amount)}</dd></div>`
  ).join('');
}
function receiptHeader(sale, print) {
  return `<header>
    ${print ? '<div class="brand">SAMA LINGERIE</div>' :
      '<img class="brand-logo" src="/img/logo-ink.png" alt="Sama Lingerie" width="130" height="50">'}
    <h1>${print ? 'In-store receipt' : 'Your receipt'}</h1>
    <p class="receipt-date">${esc(date(sale))}</p>
    <p class="attendant">Served by <strong dir="auto">${esc(receiptAttendant(sale))}</strong></p>
  </header>`;
}
function receiptDetails(sale, origin, includePhotos) {
  return `<h2 class="items-title">Items</h2>
  <ul>${lineRows(sale, origin, includePhotos)}</ul>
  <dl>${amountRows(sale)}</dl>`;
}
function paperOptions(links, paper) {
  return `<div class="paper-options" aria-label="Receipt paper size"><span>Paper size</span>
    <a href="${esc(links.paper(80))}"${paper === 80 ? ' aria-current="page"' : ''}>80 mm</a>
    <a href="${esc(links.paper(58))}"${paper === 58 ? ' aria-current="page"' : ''}>58 mm</a>
  </div>`;
}

const commonCSS = `
  *{box-sizing:border-box}
  h1,h2,p,ul,dl,dd{margin:0}
  .item{min-width:0;flex:1}
  ul{list-style:none;padding:0}
  .line-detail,.amount-row,.grand-total{display:flex;justify-content:space-between;align-items:baseline;gap:.35em}
  li,dl div{break-inside:avoid}
  b,dd{font-variant-numeric:tabular-nums;white-space:nowrap}
  strong{overflow-wrap:anywhere}
  .paper-options{display:flex;flex-wrap:wrap;align-items:center;gap:.4rem;font-size:.85rem}
  .paper-options span{margin-inline-end:.3rem}
  .paper-options a{border:1px solid #cfc2b2;padding:.3rem .6rem;border-radius:.5rem;color:inherit;text-decoration:none}
  .paper-options [aria-current]{background:#fff0d8;border-color:#b8731f;font-weight:750}
  .actions{display:flex;gap:.5rem;flex-wrap:wrap}
  .action{display:inline-flex;min-height:2.65rem;align-items:center;justify-content:center;padding:.45rem .8rem;border-radius:.55rem;border:1px solid #d5c7b6;text-decoration:none;color:#28231e;background:#fff;font:600 1rem system-ui,sans-serif;cursor:pointer}
  .action.primary{background:#28231e;border-color:#28231e;color:#fff}
`;

export function receiptHTML(sale, origin, links, paper = 80) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Your receipt | Sama Lingerie</title>
    <meta property="og:title" content="Your receipt | Sama Lingerie">
    <meta property="og:description" content="View or download your in-store receipt from Sama Lingerie.">
    <meta property="og:image" content="${esc(new URL('/img/icon-512.png', origin).href)}">
    <style>${commonCSS}
      body{margin:0;padding:clamp(.65rem,4vw,2.1rem);background:#fff8ee;color:#28231e;font:16px/1.45 system-ui,sans-serif}
      main{max-width:33rem;margin:auto;background:#fff;border:1px solid #eadecf;border-radius:1.1rem;overflow:hidden}
      article{padding:clamp(.95rem,4vw,1.6rem)}
      header{text-align:center;border-top:.38rem solid #ffc466;border-bottom:1px solid #efdfcb;padding:1.1rem 1rem;background:#fffaf2}
      .brand-logo{width:7.25rem;height:auto;display:block;margin:0 auto .35rem}
      h1{font-size:1.45rem;letter-spacing:-.035em}
      .receipt-date,.attendant{font-size:.85rem;color:#65594e;margin-top:.3rem}
      .items-title{font-size:.88rem;margin-bottom:.15rem}
      li{display:flex;align-items:center;gap:.65rem;padding:.55rem 0;border-bottom:1px solid #eee6db}
      li img{flex:none;object-fit:cover;border-radius:.35rem}
      li small{color:#62594e;font-size:.8rem}
      dl{margin:1rem 0 0}.amount-row{padding:.25rem 0;font-size:.92rem}
      .grand-total{margin-top:.65rem;padding:.65rem .7rem;background:#fff0d8;border-radius:.55rem;font-weight:800;font-size:1.12rem}
      nav{display:grid;gap:.65rem;margin-top:1.1rem}
      @media print{body{background:#fff;padding:0}main{border:0}nav{display:none}}
    </style><main>${receiptHeader(sale, false)}<article>${receiptDetails(sale, origin, true)}
      <nav aria-label="Receipt options">${paperOptions(links,paper)}<div class="actions">
        <a class="action primary" href="${esc(links.invoice)}">Open PDF invoice</a><a class="action" href="${esc(links.print)}">Print receipt</a>
      </div></nav></article></main></html>`;
}

export function receiptPrintHTML(sale, origin, links, paper = 80) {
  const width = paperWidth(paper);
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Print receipt | Sama Lingerie</title>
    <style>${commonCSS}
      body{margin:0;background:#f6f0e8;color:#151515;font:9pt/1.35 Arial,sans-serif}
      nav{max-width:28rem;margin:.8rem auto;padding:0 .7rem;display:grid;gap:.6rem}
      .thermal{box-sizing:border-box;background:#fff;width:${width}mm;margin:0 auto;padding:4mm;color:#000}
      header{text-align:center;border-bottom:1px dashed #333;padding-bottom:2.5mm;margin-bottom:2.5mm}
      .brand{font-size:14pt;font-weight:800;letter-spacing:.04em}
      h1{font-size:9pt;margin:.5mm 0 1.5mm;font-weight:600}
      .receipt-date,.attendant{font-size:8pt;line-height:1.4}
      .items-title{font-size:8pt;text-transform:uppercase;letter-spacing:.05em}
      li{padding:1.8mm 0;border-bottom:1px dotted #aaa}
      li small{font-size:8pt}
      dl{margin-top:2.5mm}
      .amount-row{padding:.5mm 0}
      .grand-total{font-size:12pt;font-weight:800;border-top:1px dashed #000;margin-top:1.7mm;padding-top:1.7mm}
      @page{margin:0}
      @media print{body{background:#fff}nav{display:none}.thermal{margin:0}}
    </style>
    <nav aria-label="Print options"><div class="actions"><button class="action primary" type="button" id="printReceipt">Print receipt</button>
      <a class="action" href="${esc(links.pdf)}">Download PDF</a>
      <a class="action" href="${esc(links.receipt)}">Back to receipt</a>
    </div>${paperOptions(links,width)}</nav>
    <main class="thermal" id="thermalReceipt" data-paper="${width}">${receiptHeader(sale, true)}${receiptDetails(sale, origin, false)}</main>
    <script src="/receipt-print.js" defer></script></html>`;
}

let fontData;
export async function receiptPDF(sale, paper = 80) {
  fontData ||= readFile(new URL('../assets/receipt-font.ttf', import.meta.url)).catch(() =>
    readFile('netlify/assets/receipt-font.ttf'));
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(await fontData, { subset: true });
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const glyphs = new Set(font.getCharacterSet());
  const safe = (value) => Array.from(String(value)).map(char => glyphs.has(char.codePointAt(0)) ? char : '·').join('');
  const width = paperWidth(paper) * 72 / 25.4;
  const edge = 4 * 72 / 25.4;
  const bodyWidth = width - edge * 2;
  const commands = [];
  let y = edge;
  function wrap(value, size, max = bodyWidth) {
    const lines = [''];
    for (const word of safe(value).trim().split(/\s+/)) {
      let i = lines.length - 1;
      if (font.widthOfTextAtSize((lines[i] ? lines[i] + ' ' : '') + word, size) <= max) {
        lines[i] += (lines[i] ? ' ' : '') + word;
        continue;
      }
      if (lines[i]) { lines.push(''); i++; }
      for (const char of word) {
        if (font.widthOfTextAtSize(lines[i] + char, size) > max && lines[i]) { lines.push(''); i++; }
        lines[i] += char;
      }
    }
    return lines;
  }
  function draw(text, size, options = {}) {
    const face = options.bold ? bold : font;
    const value = safe(text);
    const w = face.widthOfTextAtSize(value, size);
    const x = options.align === 'right' ? width - edge - w : options.align === 'center' ? (width - w) / 2 : edge;
    commands.push({ text: value, x, y: y + size, size, font: face });
  }
  function row(label, val, size = 8.5, emphasized = false) {
    const face = emphasized ? bold : font;
    const limit = bodyWidth - face.widthOfTextAtSize(safe(val), size) - 8;
    const lines = wrap(label, size, limit);
    lines.forEach((text, index) => {
      draw(text, size, { bold: emphasized });
      if (index === 0) draw(val, size, { align: 'right', bold: emphasized });
      y += size + 3;
    });
  }
  function rule(dashed = true) {
    commands.push({ rule: true, y, dashed });
    y += 5;
  }

  draw('SAMA LINGERIE', 15, { align:'center', bold:true }); y += 19;
  draw('In-store receipt', 9, { align:'center' }); y += 14;
  draw(date(sale), 8, { align:'center' }); y += 12;
  for (const line of wrap('Served by ' + receiptAttendant(sale), 8)) {
    draw(line, 8, { align:'center' }); y += 11;
  }
  y += 2; rule();
  draw('ITEMS', 8, { bold:true }); y += 13;
  for (const line of sale.lines) {
    for (const text of wrap(lineName(line), 9)) { draw(text, 9); y += 12; }
    row(lineDetail(line), money(line.totalCents), 8);
    if (line.discountCents) { draw('Discount ' + money(line.discountCents), 7.5); y += 11; }
    y += 2; rule();
  }
  for (const [label, value] of amounts(sale)) row(label,value);
  y += 4; rule(false);
  row(...totalPaid(sale), 12, true);
  const height = y + edge;
  const page = doc.addPage([width,height]);
  for (const command of commands) {
    if (command.rule) {
      page.drawLine({ start:{x:edge,y:height-command.y}, end:{x:width-edge,y:height-command.y},
        thickness:.5, color:rgb(0,0,0), ...(command.dashed ? {dashArray:[2,2]} : {}) });
    } else {
      const { text, x, y: top, size, font: face } = command;
      page.drawText(text, { x, y:height-top, size, font:face, color:rgb(0,0,0) });
    }
  }
  doc.setTitle('Sama Lingerie · In-store receipt');
  return doc.save();
}
