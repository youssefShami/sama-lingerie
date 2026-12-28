// The invoice a customer receives on WhatsApp: one A5 PDF with the shop's logo.
// The till slip for 58 and 80 mm printers stays in register-receipts.mjs.
import { readFile } from 'node:fs/promises';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import logoPNG from './invoice-logo.mjs';
import { receiptAttendant } from './register.mjs';
import { amounts, date, lineName, money, totalPaid } from './register-receipts.mjs';

const color = (hex) => rgb(...[0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255));
const INK = color('2b2b2b'), SOFT = color('6f6459'), GOLD = color('ffc466'), CREAM = color('fff8ee'), LINE = color('eadecf');
const WIDTH = 419.53, HEIGHT = 595.28, EDGE = 34, RIGHT = WIDTH - EDGE, FOOT = 66;
// Columns: item | quantity | price | total. Numbers are aligned on their right side.
const QTY = 262, PRICE = 322, NAME_WIDTH = 190;

let fontData;
const readFont = () => fontData ||= readFile(new URL('../assets/receipt-font.ttf', import.meta.url))
  .catch(() => readFile('netlify/assets/receipt-font.ttf'));

const phoneText = (digits) => '+' + (/^961\d{8}$/.test(digits) ? digits.replace(/^(961)(\d\d)(\d{3})(\d{3})$/, '$1 $2 $3 $4') : digits);

export const invoiceFilename = (sale) => 'Sama-Lingerie-Invoice-' + sale.ref;

export async function invoicePDF(sale, contact = {}) {
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const logo = await doc.embedPng(logoPNG);
  // Helvetica cannot write Arabic, so those names use the font of the till slip.
  let wide, glyphs;
  const plain = (text) => { try { regular.encodeText(text); return true; } catch { return false; } };
  const texts = sale.lines.map(lineName).concat(receiptAttendant(sale));
  if (!texts.every(plain)) {
    doc.registerFontkit(fontkit);
    wide = await doc.embedFont(await readFont(), { subset: true });
    glyphs = new Set(wide.getCharacterSet());
  }
  const written = (value, strong) => {
    const text = String(value).replaceAll('−', '-').replace(/\s+/g, ' ').trim();
    if (plain(text)) return { text, font: strong ? bold : regular };
    return wide ? { text: Array.from(text).map((char) => glyphs.has(char.codePointAt(0)) ? char : '·').join(''), font: wide }
      : { text: Array.from(text).map((char) => plain(char) ? char : '·').join(''), font: strong ? bold : regular };
  };

  // Arabic is written from the right and Latin from the left, so a mix like "M / أصفر" is drawn in pieces.
  const pieces = ({ text, font }) => font === wide ? text.split(/((?:[\u0600-\u06ff]+\s+)*[\u0600-\u06ff]+)/).filter(Boolean) : [text];
  const widthOf = (shown, size) => pieces(shown).reduce((sum, piece) => sum + shown.font.widthOfTextAtSize(piece, size), 0);

  let page, y;
  /** `x` is the left side, or the right side when `right` is set. `y` counts down from the top of the page. */
  function draw(value, x, size, { strong = false, right = false, ink = INK, at = y } = {}) {
    const shown = written(value, strong);
    let left = right ? x - widthOf(shown, size) : x;
    for (const piece of pieces(shown)) {
      page.drawText(piece, { x: left, y: HEIGHT - at, size, font: shown.font, color: ink });
      left += shown.font.widthOfTextAtSize(piece, size);
    }
  }
  const line = (at, thickness = .75, ink = LINE) => page.drawLine({ start: { x: EDGE, y: HEIGHT - at }, end: { x: RIGHT, y: HEIGHT - at }, thickness, color: ink });
  function wrap(value, size, width) {
    const rows = [''];
    const fits = (text) => widthOf(written(text, true), size) <= width;
    for (const word of String(value).trim().split(/\s+/)) {
      const joined = rows.at(-1) ? rows.at(-1) + ' ' + word : word;
      if (fits(joined)) { rows[rows.length - 1] = joined; continue; }
      if (rows.at(-1)) rows.push('');
      for (const char of word) {
        if (rows.at(-1) && !fits(rows.at(-1) + char)) rows.push('');
        rows[rows.length - 1] += char;
      }
    }
    return rows;
  }
  function columns() {
    page.drawRectangle({ x: EDGE, y: HEIGHT - y - 20, width: RIGHT - EDGE, height: 20, color: INK });
    const at = y + 13.5, white = { strong: true, ink: CREAM, at };
    draw('ITEM', EDGE + 9, 7.5, white);
    draw('QTY', QTY, 7.5, { ...white, right: true });
    draw('PRICE', PRICE, 7.5, { ...white, right: true });
    draw('TOTAL', RIGHT - 9, 7.5, { ...white, right: true });
    y += 34;
  }
  function newPage() {
    page = doc.addPage([WIDTH, HEIGHT]);
    page.drawRectangle({ x: 0, y: HEIGHT - 7, width: WIDTH, height: 7, color: GOLD });
    y = 34;
  }
  const room = (height, repeatColumns) => {
    if (y + height <= HEIGHT - FOOT) return;
    newPage();
    if (repeatColumns) columns();
  };

  newPage();
  page.drawRectangle({ x: 0, y: HEIGHT - 112, width: WIDTH, height: 105, color: CREAM });
  const logoWidth = 142, logoHeight = logoWidth * logo.height / logo.width;
  page.drawImage(logo, { x: EDGE, y: HEIGHT - 33 - logoHeight, width: logoWidth, height: logoHeight });
  draw('INVOICE', RIGHT, 21, { strong: true, right: true, at: 51 });
  draw(sale.ref, RIGHT, 8.5, { right: true, ink: SOFT, at: 67 });
  draw(date(sale), RIGHT, 8.5, { right: true, ink: SOFT, at: 80 });

  y = 134;
  draw('SERVED BY', EDGE, 7, { strong: true, ink: SOFT });
  draw('PAYMENT', RIGHT, 7, { strong: true, ink: SOFT, right: true });
  y += 13;
  draw(receiptAttendant(sale), EDGE, 10);
  draw('Paid in cash', RIGHT, 10, { right: true });
  y += 18;
  columns();

  for (const item of sale.lines) {
    const names = wrap(item.name, 9.5, NAME_WIDTH), options = item.option ? wrap(item.option, 8, NAME_WIDTH) : [];
    const notes = item.discountCents ? ['Discount ' + money(item.discountCents)] : [];
    room(names.length * 12 + (options.length + notes.length) * 10.5 + 10, true);
    draw(item.qty, QTY, 9.5, { right: true });
    draw(money(item.unitCents), PRICE, 9.5, { right: true });
    draw(money(item.totalCents), RIGHT - 9, 9.5, { right: true, strong: true });
    for (const name of names) { draw(name, EDGE + 9, 9.5, { strong: true }); y += 12; }
    for (const small of [...options, ...notes]) { draw(small, EDGE + 9, 8, { ink: SOFT }); y += 10.5; }
    line(y - 3);
    y += 13;
  }

  const rows = amounts(sale), [totalLabel, total] = totalPaid(sale);
  room(rows.length * 15 + 44);
  y += 4;
  const box = 205;
  for (const [label, value] of rows) {
    draw(label, box, 9, { ink: SOFT });
    draw(value, RIGHT - 9, 9, { right: true });
    y += 15;
  }
  page.drawRectangle({ x: box - 9, y: HEIGHT - y - 22, width: RIGHT - box + 9, height: 28, color: GOLD });
  y += 12;
  draw(totalLabel, box, 11.5, { strong: true });
  draw(total + ' USD', RIGHT - 9, 11.5, { strong: true, right: true });

  const pages = doc.getPages();
  const reach = [contact.whatsapp && 'WhatsApp ' + phoneText(contact.whatsapp), contact.instagram && 'Instagram @' + contact.instagram].filter(Boolean).join('   ·   ');
  pages.forEach((sheet, index) => {
    page = sheet;
    line(HEIGHT - 50);
    draw('Thank you for shopping with Sama Lingerie', EDGE, 8.5, { strong: true, at: HEIGHT - 35 });
    if (reach) draw(reach, EDGE, 8, { ink: SOFT, at: HEIGHT - 23 });
    if (pages.length > 1) draw(`Page ${index + 1} of ${pages.length}`, RIGHT, 8, { ink: SOFT, right: true, at: HEIGHT - 23 });
  });
  doc.setTitle('Sama Lingerie · Invoice ' + sale.ref);
  doc.setAuthor('Sama Lingerie');
  return doc.save();
}
