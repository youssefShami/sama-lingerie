export const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
export const id = (value) => typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,40}$/i.test(value) &&
  !['constructor', 'prototype'].includes(value.toLowerCase());
export const text = (value, max, min = 0) => typeof value === 'string' && value.trim().length >= min &&
  value.length <= max && !/[<>\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value);
export const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
export const barcode = (value) => typeof value === 'string' && /^(?:[a-zA-Z0-9][a-zA-Z0-9._/-]{0,63})?$/.test(value);

/** A return request: which lines, how many units, how much money goes back. */
export function returnRequest(body) {
  const { requestId, lines, refundCents, restock, reason = '' } = body;
  if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId) || typeof restock !== 'boolean' ||
      !integer(refundCents, 0, 9999999999) || !text(reason, 200) || !Array.isArray(lines) || !lines.length || lines.length > 100 ||
      !lines.every(line => object(line) && integer(line.index, 0, 99) && integer(line.qty, 1, 9999)) ||
      new Set(lines.map(line => line.index)).size !== lines.length) return null;
  return { requestId, refundCents, restock, reason: reason.trim(), lines: lines.map(({ index, qty }) => ({ index, qty })) };
}

export function imageURL(value, optional = false) {
  if (optional && (value === '' || value == null)) return true;
  if (typeof value !== 'string' || value.length > 1500 || /[\s<>"'\\]/.test(value)) return false;
  if (/^(?:\/api\/img\/|\/?img\/)[a-z0-9][a-z0-9._-]*\.(?:png|jpe?g|webp|avif)$/i.test(value)) return true;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch { return false; }
}

export async function readJSON(request, max = 8192) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) {
    throw Object.assign(new Error('JSON content type required'), { status: 415 });
  }
  const contentLength = Number(request.headers.get('content-length') || 0);
  const reader = request.body?.getReader();
  if (!reader) throw Object.assign(new Error('JSON body required'), { status: 400 });
  const chunks = [];
  let size = 0;
  if (contentLength <= max) {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) break;
      chunks.push(value);
    }
  }
  if (size > max || contentLength > max) {
    await reader.cancel().catch(() => {});
    throw Object.assign(new Error('Request too large'), { status: 413 });
  }
  try {
    const parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)), (key, value) => {
      if (['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('Unsupported key');
      return value;
    });
    if (!object(parsed)) throw new Error('Object required');
    return parsed;
  } catch {
    throw Object.assign(new Error('Invalid JSON object'), { status: 400 });
  }
}
