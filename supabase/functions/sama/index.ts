import './node-globals.mjs';
import { timingSafeEqual } from 'node:crypto';
import auth from '../../../netlify/functions/auth.mjs';
import recovery from '../../../netlify/functions/recovery.mjs';
import catalog from '../../../netlify/functions/catalog.mjs';
import img from '../../../netlify/functions/img.mjs';
import inventory from '../../../netlify/functions/inventory.mjs';
import orders from '../../../netlify/functions/orders.mjs';
import register from '../../../netlify/functions/register.mjs';
import receipt from '../../../netlify/functions/register-receipt.mjs';
import owner from '../../../netlify/functions/owner.mjs';
import upload from '../../../netlify/functions/upload.mjs';
import whatsapp from '../../../netlify/functions/whatsapp.mjs';
import { backupHistory, queueBackup } from '../../../netlify/lib/backups.mjs';

const routes = new Map([
  ['/api/auth', auth], ['/api/recovery-config', recovery], ['/api/catalog', catalog], ['/api/inventory', inventory],
  ['/api/orders', orders], ['/api/register', register], ['/api/owner', owner], ['/api/upload', upload],
  ['/api/whatsapp', whatsapp]
]);
const patterns = [
  [/^\/api\/img\/([\w.-]+)$/, 'key', img],
  [/^\/api\/register-receipt\/([0-9a-f-]+)$/, 'id', receipt],
  [/^\/r\/([\w-]+)$/, 'code', receipt]
] as const;

const proxiedHeaders = ['accept', 'content-type', 'cookie', 'origin', 'sec-fetch-site', 'x-key', 'x-catalog-version', 'x-hub-signature-256', 'x-webhook-signature'];
const trustedHosts = new Set((Deno.env.get('SAMA_ALLOWED_HOSTS') || '').split(',').map(host => host.trim()).filter(Boolean));
const proxyKey = Deno.env.get('SAMA_PROXY_KEY') || '';
const scheduleKey = Deno.env.get('SAMA_SCHEDULE_KEY') || '';
const productionOrigin = Deno.env.get('SAMA_PRODUCTION_ORIGIN') || '';

function matches(secret: string, header: string | null) {
  if (!secret || !header) return false;
  const expected = new TextEncoder().encode(secret);
  const supplied = new TextEncoder().encode(header);
  return expected.byteLength === supplied.byteLength && timingSafeEqual(expected, supplied);
}

function makeContext(origin: string, ip = '', params = {}) {
  const scope = globalThis as typeof globalThis & { EdgeRuntime?: { waitUntil(promise: Promise<unknown>): void } };
  return {
    params, ip, site: { url: origin },
    deploy: { id: Deno.env.get('DENO_DEPLOYMENT_ID') || 'supabase-edge', context: 'production' },
    waitUntil: scope.EdgeRuntime?.waitUntil.bind(scope.EdgeRuntime)
  };
}

// Supabase rewrites HTML responses to plain text and replaces their security policy.
// Carry the originals in private headers; the Cloudflare relay restores them.
function preserveHeaders(response: Response) {
  const headers = new Headers(response.headers);
  for (const name of ['content-type', 'content-security-policy']) {
    const value = headers.get(name);
    if (value) headers.set('x-sama-' + name, value);
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function fail(status: number) {
  return Response.json({ error: status === 404 ? 'Not found' : 'Access denied' }, {
    status, headers: { 'cache-control': 'no-store' }
  });
}

Deno.serve(async incoming => {
  try {
    if (incoming.headers.has('x-sama-schedule-key')) {
      if (!matches(scheduleKey, incoming.headers.get('x-sama-schedule-key')) || incoming.method !== 'POST' || !productionOrigin) return fail(403);
      const context = makeContext(productionOrigin);
      const history = await backupHistory();
      const active = history.find(job => job.status === 'running' || job.status === 'queued');
      const id = active?.id || await queueBackup(context, 'Scheduled');
      return Response.json({ id }, { status: 202, headers: { 'cache-control': 'no-store' } });
    }

    if (!matches(proxyKey, incoming.headers.get('x-sama-proxy-key'))) return fail(403);
    const original = new URL(incoming.headers.get('x-sama-request-url') || '');
    if (original.protocol !== 'https:' || !trustedHosts.has(original.host) || original.username || original.password) return fail(403);

    const headers = new Headers();
    for (const name of proxiedHeaders) {
      const value = incoming.headers.get(name);
      if (value) headers.set(name, value);
    }
    const body = ['GET', 'HEAD'].includes(incoming.method) ? undefined : incoming.body;
    const req = new Request(original, { method: incoming.method, headers, body });
    const ip = incoming.headers.get('x-sama-client-ip') || 'unknown';
    const route = routes.get(original.pathname);
    if (route) return preserveHeaders(await route(req, makeContext(original.origin, ip)));
    for (const [pattern, key, handler] of patterns) {
      const match = pattern.exec(original.pathname);
      if (match) return preserveHeaders(await handler(req, makeContext(original.origin, ip, { [key]: match[1] })));
    }
    return fail(404);
  } catch (error) {
    console.error('Sama edge request failed', error instanceof Error ? error.name : 'unknown');
    return Response.json({ error: 'The store service is temporarily unavailable' }, { status: 503 });
  }
});
