const allowedMethods = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'];
const CATALOGUE_SECONDS = 60;
const forwardHeaders = ['accept', 'content-type', 'cookie', 'origin', 'sec-fetch-site', 'x-key', 'x-catalog-version', 'x-hub-signature-256', 'x-webhook-signature'];

export async function onRequest({ request, env, next, waitUntil }) {
  const original = new URL(request.url);
  const { pathname } = original;
  if (!pathname.startsWith('/api/') && !pathname.startsWith('/r/')) return next();
  if (!allowedMethods.includes(request.method)) return new Response(null, { status: 405 });
  if (!env.SAMA_EDGE_URL || !env.SAMA_PROXY_KEY) return unavailable();

  const previewRead = ['GET', 'HEAD'].includes(request.method);
  const signIn = pathname === '/api/auth' && request.method === 'POST';
  if (env.SAMA_WRITE_MODE !== 'enabled' && !previewRead && !signIn) {
    return Response.json({ error: 'This store preview is read-only.' }, { status: 503, headers: { 'cache-control': 'no-store' } });
  }

  // Public catalogue and photos only. Fresh reads (?t=, ?quote=), stock, orders and staff data are never cached.
  const photo = /^\/api\/img\/[\w.-]+$/.test(pathname);
  const catalogue = pathname === '/api/catalog';
  const cacheKey = new Request(original.origin + pathname);
  const cacheable = request.method === 'GET' && !original.search && (photo || catalogue);
  if (cacheable) {
    const saved = await caches.default.match(cacheKey);
    if (saved) return forBrowser(saved, photo);
  }

  try {
    const endpoint = new URL(env.SAMA_EDGE_URL);
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password) return unavailable();
    endpoint.search = '';
    endpoint.hash = '';
    const headers = new Headers();
    for (const name of forwardHeaders) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }
    headers.set('x-sama-proxy-key', env.SAMA_PROXY_KEY);
    headers.set('x-sama-request-url', original.href);
    headers.set('x-sama-client-ip', request.headers.get('cf-connecting-ip') || '');
    const response = await fetch(endpoint, {
      method: request.method, headers, redirect: 'manual', body: previewRead ? undefined : request.body
    });
    if (response.status >= 500) return unavailable();
    const result = restoreHeaders(response);
    if (catalogue && request.method === 'PUT' && response.ok) waitUntil(caches.default.delete(cacheKey));
    if (!cacheable || response.status !== 200) return result;
    const copy = new Response(result.clone().body, result);
    copy.headers.set('cache-control', 'public, max-age=' + (photo ? 2592000 : CATALOGUE_SECONDS));
    copy.headers.delete('set-cookie');
    waitUntil(caches.default.put(cacheKey, copy));
    return forBrowser(result, photo);
  } catch {
    return unavailable();
  }
}

// Browsers keep photos for a year (each upload has its own name) but always recheck the catalogue.
function forBrowser(response, photo) {
  const result = new Response(response.body, response);
  result.headers.set('cache-control', photo ? 'public, max-age=31536000, immutable' : 'public, max-age=0, must-revalidate');
  return result;
}

// Supabase serves HTML as plain text, so the Edge Function sends the original values separately.
function restoreHeaders(response) {
  const headers = new Headers(response.headers);
  for (const name of ['content-type', 'content-security-policy']) {
    const value = headers.get('x-sama-' + name);
    headers.delete('x-sama-' + name);
    if (value) headers.set(name, value);
    else if (name === 'content-security-policy') headers.delete(name);
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function unavailable() {
  return Response.json({ error: 'The store service is temporarily unavailable.' }, {
    status: 503, headers: { 'cache-control': 'no-store' }
  });
}
