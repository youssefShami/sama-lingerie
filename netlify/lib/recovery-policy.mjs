// Provider-verified identity checks for a proposed owner recovery flow.
// This module deliberately neither creates staff sessions nor writes accounts.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FIVE_MINUTES = 300;
const THIRTY_MINUTES = 1800;

function validConfig(config, now) {
  return config?.enabled === true &&
    typeof config.userId === 'string' && UUID.test(config.userId) &&
    typeof config.email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(config.email) &&
    typeof config.issuer === 'string' && /^https:\/\/[^\s/]+\/auth\/v1$/.test(config.issuer) &&
    Number.isSafeInteger(config.expiresAt) && config.expiresAt > now &&
    config.expiresAt <= now + THIRTY_MINUTES;
}

// Only call with an auth client for the server's configured Supabase project.
// Its getUser and getClaims methods must perform provider-backed JWT verification.
export async function verifyOwnerRecoveryProof(auth, token, config, now = Math.floor(Date.now() / 1000)) {
  if (!Number.isSafeInteger(now) || !validConfig(config, now) ||
    typeof token !== 'string' || token.length < 32 || token.length > 8192 ||
    typeof auth?.getUser !== 'function' || typeof auth?.getClaims !== 'function') return false;
  try {
    const [identity, verified] = await Promise.all([auth.getUser(token), auth.getClaims(token)]);
    if (identity?.error || verified?.error) return false;
    const user = identity?.data?.user;
    const claims = verified?.data?.claims;
    if (!user || !claims || user.id !== config.userId || claims.sub !== config.userId ||
      typeof user.email !== 'string' || user.email.toLowerCase() !== config.email.toLowerCase() ||
      typeof claims.email !== 'string' || claims.email.toLowerCase() !== config.email.toLowerCase() ||
      typeof user.email_confirmed_at !== 'string' ||
      !Number.isFinite(Date.parse(user.email_confirmed_at)) || Date.parse(user.email_confirmed_at) > now * 1000 ||
      claims.iss !== config.issuer || claims.role !== 'authenticated' ||
      claims.is_anonymous !== false || claims.aal !== 'aal2' ||
      !(claims.aud === 'authenticated' || (Array.isArray(claims.aud) && claims.aud.includes('authenticated'))) ||
      typeof claims.session_id !== 'string' || !UUID.test(claims.session_id) ||
      !Number.isSafeInteger(claims.exp) || claims.exp <= now ||
      !Number.isSafeInteger(claims.iat) || claims.iat > now) return false;

    // A past MFA login isn't sufficient for account recovery.
    // Require both a currently enrolled TOTP factor and a recent TOTP verification.
    if (!Array.isArray(user.factors) || !user.factors.some(factor =>
      factor?.factor_type === 'totp' && factor.status === 'verified')) return false;
    return Array.isArray(claims.amr) && claims.amr.some(method =>
      method?.method === 'totp' && Number.isSafeInteger(method.timestamp) &&
      method.timestamp <= now && method.timestamp >= now - FIVE_MINUTES);
  } catch {
    // Network failures and provider SDK incompatibilities must fail closed.
    return false;
  }
}
