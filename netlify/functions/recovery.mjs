// The normal staff login remains unchanged. This separate, time-limited
// recovery facility is unavailable unless explicitly configured server-side.
import { createHash } from 'node:crypto';
import { json, sameOrigin, forbidden, invalidBody } from '../lib/api.mjs';
import { sb, backend, SUPABASE_URL, transact } from '../lib/db.mjs';
import { readJSON } from '../lib/validation.mjs';
import { recoverOwnerAccounts } from '../lib/accounts.mjs';
import { ownerRecoveryWindow, recoveryOrigin, publicAuthKey } from '../lib/recovery-window.mjs';

function env(key) {
  try { return globalThis.Netlify?.env.get(key) || process.env[key] || ''; }
  catch { return process.env[key] || ''; }
}

const missing = () => json({ error: 'Owner recovery is unavailable' }, 404);
async function limit(ip, grantId) {
  const key = 'login-recovery-' + createHash('sha256').update(grantId + ':' + (ip || 'unknown')).digest('hex');
  return transact(key, current => {
    const now = Date.now();
    const entry = current?.expires > now ? current : { count: 0, expires: now + 300000 };
    if (entry.count >= 5) return { result: true };
    return { value: { ...entry, count: entry.count + 1 }, result: false };
  });
}

export default async (req, context) => {
  const origin = recoveryOrigin(env('SAMA_PRODUCTION_ORIGIN'));
  const authOrigin = recoveryOrigin(SUPABASE_URL);
  if (backend !== 'supabase' || !origin || !authOrigin || env('SAMA_RECOVERY_SETUP_ENABLED') !== 'true') return missing();
  if (new URL(req.url).origin !== origin || !sameOrigin(req)) return forbidden();

  const window = ownerRecoveryWindow(env);
  if (req.method === 'GET') {
    // Only the public anon/publishable key may go to the browser.
    // Deliberately never use the service-role key as a fallback.
    const publicKey = env('SUPABASE_ANON_KEY');
    if (!publicAuthKey(publicKey)) return missing();
    return json({ enabled: true, recoveryEnabled: !!window, url: authOrigin, publicKey });
  }

  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (req.headers.get('origin') !== origin) return forbidden();
  if (!window) return missing();
  let body;
  try { body = await readJSON(req, 12288); } catch (error) { return invalidBody(error); }
  if (await limit(context?.ip, window.grantId)) return json({ error: 'Try again later' }, 429);
  const recovered = await recoverOwnerAccounts(sb().auth, body.proof,
    { ...window, issuer: authOrigin + '/auth/v1' },
    { admin1: body.admin1, superadmin: body.superadmin });
  return recovered ? json({ ok: true }) : json({ error: 'Recovery unsuccessful' }, 403);
};

export const config = { path: '/api/recovery-config' };
