// POST   /api/upload      (body = image bytes, headers x-key + content-type) -> { url }
// DELETE /api/upload?key= -> removes an image
// GET    /api/upload      -> lists stored image keys
import { json, requireAdmin } from '../lib/api.mjs';
import { putImage, deleteImage, listImages, backend } from '../lib/db.mjs';

function matchesImage(bytes, type) {
  const value = Buffer.from(bytes);
  if (type === 'image/jpeg') return value.subarray(0, 3).equals(Buffer.from([255, 216, 255]));
  if (type === 'image/png') return value.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (type === 'image/webp') return value.toString('ascii', 0, 4) === 'RIFF' && value.toString('ascii', 8, 12) === 'WEBP';
  return value.toString('ascii', 4, 8) === 'ftyp' && ['avif', 'avis'].includes(value.toString('ascii', 8, 12));
}

const MAX = 4_500_000; // bytes; the dashboard compresses to ~100-400 KB before upload

export default async (req) => {
  const denial = await requireAdmin(req);
  if (denial) return denial;

  if (req.method === 'POST') {
    const key = req.headers.get('x-key') || '';
    const type = (req.headers.get('content-type') || '').split(';')[0].trim();
    if (!/^[a-z0-9][\w.-]{0,115}\.(?:webp|jpe?g|png|avif)$/i.test(key) || !/^image\/(webp|jpeg|png|avif)$/.test(type)) return json({ error: 'need x-key and an image content-type' }, 400);
    if (Number(req.headers.get('content-length')) > MAX) return json({ error: 'image too large' }, 413);
    const buf = await req.arrayBuffer();
    if (!buf.byteLength) return json({ error: 'empty body' }, 400);
    if (buf.byteLength > MAX) return json({ error: 'image too large' }, 413);
    if (!matchesImage(buf, type)) return json({ error: 'Image data does not match its format' }, 400);
    try {
      const url = await putImage(key, buf, type);
      return json({ ok: true, url, size: buf.byteLength, backend });
    } catch (e) { return json({ error: 'Photo storage temporarily unavailable' }, 503); }
  }
  if (req.method === 'DELETE') {
    const key = new URL(req.url).searchParams.get('key') || '';
    if (!/^[a-z0-9][\w.-]{0,119}$/i.test(key)) return json({ error: 'key required' }, 400);
    await deleteImage(key);
    return json({ ok: true });
  }
  if (req.method === 'GET') return json({ images: await listImages(), backend });
  return json({ error: 'method not allowed' }, 405);
};

export const config = { path: '/api/upload' };
