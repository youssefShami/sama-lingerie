// Forgot password is off unless the server is explicitly configured for it.
// Every value comes from server configuration; a browser can set none of them.
const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function recoveryOrigin(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === value && !url.username && !url.password ? url.origin : null;
  } catch { return null; }
}

/** The owner mailbox and the one page the emailed link may open, or null when anything is missing or malformed. */
export function recoverySettings(env, origin) {
  const address = env('SAMA_RECOVERY_EMAIL');
  const callback = env('SAMA_RECOVERY_CALLBACK');
  if (env('SAMA_RECOVERY_ENABLED') !== 'true' || !origin || !email.test(address) ||
      !callback.startsWith(origin + '/') ||
      !/^\/sama-studio-[a-f0-9]{24}\/recovery$/.test(callback.slice(origin.length))) return null;
  return { email: address, callback };
}

// A guard against misconfiguration, not authentication: the email request must use a
// browser-grade key, never the service-role key.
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
