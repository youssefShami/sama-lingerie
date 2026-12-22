// Keep the existing photo URLs usable after storage migrations.
import { getImageStream } from '../lib/db.mjs';

export default async (req, context) => {
  const key = context.params.key || '';
  if (!/^[\w.-]{1,120}$/.test(key)) return new Response('bad key', { status: 400 });
  const res = await getImageStream(key);
  if (!res) return new Response('not found', { status: 404, headers: { 'cache-control': 'no-store' } });
  const type = res.metadata?.type;
  if (!/^image\/(webp|jpeg|png|avif)$/.test(type || '')) return new Response('not found', { status: 404 });
  return new Response(res.data, {
    headers: {
      'content-type': type,
      'x-content-type-options': 'nosniff',
      'cache-control': 'public, max-age=31536000, immutable',
      'netlify-cdn-cache-control': 'public, max-age=31536000, immutable'
    }
  });
};

export const config = { path: '/api/img/:key' };
