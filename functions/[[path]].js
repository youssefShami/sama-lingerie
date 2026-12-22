const allowedMethods = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'];
const forwardHeaders = ['accept', 'content-type', 'cookie', 'origin', 'sec-fetch-site', 'x-key', 'x-catalog-version'];

export async function onRequest({ request, env, next }) {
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
    return restoreHeaders(response);
  } catch {
    return unavailable();
  }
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
