// Forgot password for the Superadmin account. Normal staff sign-in is unchanged.
//   POST { action: 'email' }      -> emails a one-time link to the configured owner mailbox
//   POST { proof, password }      -> after that link is opened, sets a new Superadmin password
// The mailbox and the page the link opens come from server configuration only.
import { createClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';
import { json, sameOrigin, forbidden, invalidBody } from '../lib/api.mjs';
import { sb, backend, SUPABASE_URL, transact } from '../lib/db.mjs';
import { readJSON } from '../lib/validation.mjs';
import { recoverOwner } from '../lib/accounts.mjs';
import { recoverySettings, recoveryOrigin, publicAuthKey } from '../lib/recovery-window.mjs';

function env(key) {
  try { return globalThis.Netlify?.env.get(key) || process.env[key] || ''; }
  catch { return process.env[key] || ''; }
}

const missing = () => json({ error: 'Password recovery is unavailable' }, 404);
// The key starts with "login-" so these counters stay out of backups, like sign-in counters.
async function limited(scope, who, max, seconds) {
  const key = 'login-recovery-' + createHash('sha256').update(scope + ':' + (who || 'unknown')).digest('hex');
  return transact(key, current => {
    const now = Date.now();
    const entry = current?.expires > now ? current : { count: 0, expires: now + seconds * 1000 };
    if (entry.count >= max) return { result: true };
    return { value: { ...entry, count: entry.count + 1 }, result: false };
  });
}

export default async (req, context) => {
  const origin = recoveryOrigin(env('SAMA_PRODUCTION_ORIGIN'));
  const authOrigin = recoveryOrigin(SUPABASE_URL);
  const settings = recoverySettings(env, origin);
  if (backend !== 'supabase' || !authOrigin || !settings) return missing();
  if (new URL(req.url).origin !== origin || !sameOrigin(req)) return forbidden();

  if (req.method === 'GET') return json({ enabled: true });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (req.headers.get('origin') !== origin) return forbidden();
  let body;
  try { body = await readJSON(req, 12288); } catch (error) { return invalidBody(error); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return forbidden();

  if (body.action === 'email') {
    // Nothing else may ride along: no address, no redirect.
    if (Object.keys(body).length !== 1) return forbidden();
    const key = env('SUPABASE_ANON_KEY');
    if (!publicAuthKey(key)) return missing();
    // Per visitor, and for everyone together, so the owner's inbox cannot be flooded.
    if (await limited('email', context?.ip, 3, 900) || await limited('email-total', 'all', 6, 3600)) {
      return json({ error: 'Try again later' }, 429);
    }
    const provider = createClient(authOrigin, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    try {
      const { error } = await provider.auth.signInWithOtp({
        email: settings.email, options: { shouldCreateUser: false, emailRedirectTo: settings.callback }
      });
      if (!error) return json({ ok: true }, 202);
    } catch { /* Never expose provider diagnostics. */ }
    return json({ error: 'Email unavailable' }, 503);
  }

  if (Object.keys(body).some(name => name !== 'proof' && name !== 'password')) return forbidden();
  if (await limited('reset', context?.ip, 5, 300)) return json({ error: 'Try again later' }, 429);
  const recovered = await recoverOwner(sb().auth, body.proof,
    { email: settings.email, issuer: authOrigin + '/auth/v1' }, body.password);
  return recovered ? json({ ok: true }) : json({ error: 'Recovery unsuccessful' }, 403);
};

export const config = { path: '/api/recovery-config' };
