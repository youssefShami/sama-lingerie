// The Cloudflare relay may cache only the public catalogue and photos.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../functions/[[path]].js', import.meta.url), 'utf8');
const { onRequest } = await import('data:text/javascript,' + encodeURIComponent(source));
const shop = 'https://shop.example';
let saved, calls, status;

beforeEach(() => {
  saved = new Map(); calls = 0; status = 200;
  globalThis.caches = { default: {
    match: async key => saved.get(key.url)?.clone(),
    put: async (key, value) => { saved.set(key.url, value); },
    delete: async key => saved.delete(key.url)
  } };
  globalThis.fetch = async () => new Response('reply ' + ++calls, { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
});

async function ask(path, method = 'GET') {
  const work = [];
  const response = await onRequest({
    request: new Request(shop + path, { method, body: method === 'GET' ? undefined : '{}' }),
    env: { SAMA_EDGE_URL: 'https://edge.example/sama', SAMA_PROXY_KEY: 'test', SAMA_WRITE_MODE: 'enabled' },
    next: () => new Response('static'), waitUntil: promise => work.push(promise)
  });
  const text = await response.text();
  await Promise.all(work);
  return { text, cache: response.headers.get('cache-control') };
}

test('the catalogue is reused briefly and browsers still recheck it', async () => {
  assert.equal((await ask('/api/catalog')).text, 'reply 1');
  const second = await ask('/api/catalog');
  assert.equal(second.text, 'reply 1');
  assert.equal(second.cache, 'public, max-age=0, must-revalidate');
  assert.equal(saved.get(shop + '/api/catalog').headers.get('cache-control'), 'public, max-age=60');
});

test('photos are reused and kept by browsers', async () => {
  await ask('/api/img/a_1.webp');
  assert.deepEqual(await ask('/api/img/a_1.webp'), { text: 'reply 1', cache: 'public, max-age=31536000, immutable' });
});

test('publishing clears the saved catalogue, and dashboard reads skip it', async () => {
  await ask('/api/catalog');
  assert.equal((await ask('/api/catalog?t=1')).text, 'reply 2');
  await ask('/api/catalog', 'PUT');
  assert.equal(saved.size, 0);
  assert.equal((await ask('/api/catalog')).text, 'reply 4');
});

test('private data, stock and errors are never cached', async () => {
  for (const path of ['/api/orders', '/api/auth', '/api/register', '/api/owner', '/api/inventory?availability=1', '/r/code']) {
    const { cache } = await ask(path);
    assert.equal(cache, 'no-store', path);
  }
  status = 404;
  await ask('/api/img/missing.webp');
  await ask('/api/catalog');
  assert.equal(saved.size, 0);
});
