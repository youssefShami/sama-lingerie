// Checks that a recovery request really comes from a fresh click on the reset email
// sent to the owner's mailbox. This module never writes accounts or creates staff sessions.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const LINK_SECONDS = 900;
// Sign-in methods that prove a click on an emailed link. A password or social sign-in never qualifies.
const EMAIL_LINK = new Set(['otp', 'magiclink']);

const validConfig = (config) => typeof config?.email === 'string' && EMAIL.test(config.email) &&
  typeof config.issuer === 'string' && /^https:\/\/[^\s/]+\/auth\/v1$/.test(config.issuer);

// Only call with an auth client for the server's own Supabase project: getUser and getClaims
// must verify the token with the provider. Returns the provider session ID, or false.
export async function verifyOwnerRecoveryProof(auth, token, config, now = Math.floor(Date.now() / 1000)) {
  if (!Number.isSafeInteger(now) || !validConfig(config) ||
      typeof token !== 'string' || token.length < 32 || token.length > 8192 ||
      typeof auth?.getUser !== 'function' || typeof auth?.getClaims !== 'function') return false;
  try {
    const [identity, verified] = await Promise.all([auth.getUser(token), auth.getClaims(token)]);
    if (identity?.error || verified?.error) return false;
    const user = identity?.data?.user;
    const claims = verified?.data?.claims;
    const owner = config.email.toLowerCase();
    if (!user || !claims || typeof user.id !== 'string' || !UUID.test(user.id) || claims.sub !== user.id ||
        typeof user.email !== 'string' || user.email.toLowerCase() !== owner ||
        typeof claims.email !== 'string' || claims.email.toLowerCase() !== owner ||
        typeof user.email_confirmed_at !== 'string' ||
        !Number.isFinite(Date.parse(user.email_confirmed_at)) || Date.parse(user.email_confirmed_at) > now * 1000 ||
        claims.iss !== config.issuer || claims.role !== 'authenticated' || claims.is_anonymous !== false ||
        !(claims.aud === 'authenticated' || (Array.isArray(claims.aud) && claims.aud.includes('authenticated'))) ||
        typeof claims.session_id !== 'string' || !UUID.test(claims.session_id) ||
        !Number.isSafeInteger(claims.exp) || claims.exp <= now ||
        !Number.isSafeInteger(claims.iat) || claims.iat > now) return false;

    // The session must have started from the emailed link, within the last 15 minutes.
    // Refreshing an old session does not count as a new click.
    const methods = Array.isArray(claims.amr) ? claims.amr.filter(entry => entry?.method !== 'token_refresh') : [];
    if (!methods.length || !methods.every(entry => EMAIL_LINK.has(entry?.method) &&
        Number.isSafeInteger(entry.timestamp) && entry.timestamp <= now && entry.timestamp >= now - LINK_SECONDS)) return false;
    return claims.session_id;
  } catch {
    // Network failures and provider incompatibilities must fail closed.
    return false;
  }
}
