// Fixed-window counters for public actions, stored next to the sign-in counters.
import { createHash } from 'node:crypto';
import { transact } from './db.mjs';

/** Count one use. Returns true when `who` already used `scope` `max` times in this window. */
export async function overLimit(scope, who, max, seconds) {
  // "login-" keeps these short-lived counters out of store backups. Only a digest of the visitor is kept.
  const key = 'login-' + scope + '-' + createHash('sha256').update(scope + ':' + who).digest('hex');
  return transact(key, (current) => {
    const now = Date.now();
    const entry = current?.expires > now ? current : { count: 0, expires: now + seconds * 1000 };
    if (entry.count >= max) return { result: true };
    return { value: { count: entry.count + 1, expires: entry.expires }, result: false };
  });
}
