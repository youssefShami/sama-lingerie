// Recovery is disabled unless the operator has explicitly opened a short window.
// All values originate from server configuration; no browser can set them.
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function ownerRecoveryWindow(env, now = Math.floor(Date.now() / 1000)) {
  const expiresAt = Number(env('SAMA_RECOVERY_UNTIL'));
  const userId = env('SAMA_RECOVERY_UID');
  const grantId = env('SAMA_RECOVERY_GRANT_ID');
  const address = env('SAMA_RECOVERY_EMAIL');
  if (env('SAMA_RECOVERY_ENABLED') !== 'true' ||
      !uuid.test(userId) || !uuid.test(grantId) || !email.test(address) ||
      !Number.isSafeInteger(expiresAt) || expiresAt <= now || expiresAt > now + 1800) return null;
  return { enabled: true, userId, grantId, email: address, expiresAt };
}
export function recoveryOrigin(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === value && !url.username && !url.password ? url.origin : null;
  } catch { return null; }
}

// This is a disclosure guard, not JWT authentication. Only intentionally
// browser-facing key types may be returned by the configuration endpoint.
export function publicAuthKey(value) {
  if (typeof value !== 'string' || !value || value.length > 8192) return false;
  if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(value)) return true;
  try {
    const parts = value.split('.');
    if (parts.length !== 3 || parts.some(part => !/^[A-Za-z0-9_-]+$/.test(part))) return false;
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return payload?.role === 'anon';
  } catch { return false; }
}
