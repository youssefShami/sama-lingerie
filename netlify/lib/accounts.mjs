import { createHash, randomBytes, randomUUID, scrypt as derive, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { getSetting, transact } from './db.mjs';
import { verifyOwnerRecoveryProof } from './recovery-policy.mjs';

const STATE = 'accounts-v1';
export const OWNER = 'superadmin';
export const isAdmin = (user) => user?.role === 'admin' || user?.role === 'superadmin';
const COOKIE = '__Secure-sama-session';
// Seconds without use before a sign-in ends. Opening or using the dashboard starts the time again.
const HOUR = 60 * 60;
const lifetime = (user) => user.role === 'superadmin' ? 8 * HOUR : 7 * 24 * HOUR;
const WINDOW = 15 * 60 * 1000;
const scrypt = promisify(derive);
const digest = (value) => createHash('sha256').update(value).digest('hex');
const random = () => randomBytes(32).toString('hex');
const dummySalt = random();
const empty = () => ({ users: {} });
const hashPassword = async (password, salt) => (await scrypt(password, salt, 64, {
  N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024
})).toString('hex');

export const username = (value) => typeof value === 'string' && /^(?!(?:constructor|prototype)$)[a-z][a-z0-9._-]{2,31}$/.test(value);
export const password = (value) => typeof value === 'string' && value.length >= 12 && value.length <= 128;
const match = (a, b) => typeof a === 'string' && typeof b === 'string' && /^[a-f0-9]+$/.test(a) &&
  /^[a-f0-9]+$/.test(b) && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

function legacyPassword() {
  try { return globalThis.Netlify?.env.get('SAMA_ADMIN_PASSWORD') || process.env.SAMA_ADMIN_PASSWORD || ''; }
  catch { return process.env.SAMA_ADMIN_PASSWORD || ''; }
}

const accounts = async () => (await getSetting(STATE)) || empty();
const safeUser = (user) => ({
  username: user.username, role: user.role, staffId: user.staffId || user.username,
  canDiscount: isAdmin(user) || user.discount === true
});
function record(state, actor, action, target) {
  state.audit = [{ at: new Date().toISOString(), actor: actor.username, action, target }, ...(state.audit || [])].slice(0, 100);
}
export async function accountDiagnostics() {
  const state = await accounts();
  return { ownerActive: state.users[OWNER]?.role === 'superadmin',
    activeAccounts: Object.keys(state.users).length, accountActivity: state.audit || [] };
}
const readSession = (request) => {
  const cookie = (request.headers.get('cookie') || '').split(';').map((part) => part.trim())
    .find((part) => part.startsWith(COOKIE + '='));
  const [name, key] = (cookie?.slice(COOKIE.length + 1) || '').split(':');
  if (username(name) && /^[a-f0-9]{64}$/.test(key || '')) return { name, hash: digest(key), value: name + ':' + key };
};

export function sessionCookie(value = '', seconds = 0) {
  return `${COOKIE}=${value}; Max-Age=${value ? seconds : 0}; Path=/api; HttpOnly; Secure; SameSite=Strict`;
}

export async function identity(request) {
  const session = readSession(request);
  if (!session) return null;
  const user = (await accounts()).users[session.name];
  return user?.sessions?.[session.hash] > Date.now() ? safeUser(user) : null;
}

export async function loginLimit(name, ip, known) {
  const now = Date.now();
  const bucket = (key, max) => transact('login-' + digest(key), (current) => {
    const state = current && current.expires > now ? current : { count: 0, expires: now + WINDOW };
    if (state.count >= max) return { result: Math.ceil((state.expires - now) / 1000) };
    return { value: { ...state, count: state.count + 1 }, result: 0 };
  });
  // Limit by address first so random usernames cannot create arbitrary account buckets.
  const addressLimit = await bucket('ip:' + (ip || 'unknown'), 30);
  return addressLimit || await bucket('account:' + (known ? name : 'unknown'), known ? 10 : 30);
}

function newSession(user) {
  const key = random();
  const now = Date.now();
  user.sessions = Object.fromEntries(Object.entries(user.sessions || {})
    .filter(([, expiry]) => expiry > now).sort((a, b) => a[1] - b[1]).slice(-11));
  user.sessions[digest(key)] = now + lifetime(user) * 1000;
  return { user: safeUser(user), cookie: sessionCookie(user.username + ':' + key, lifetime(user)) };
}

/** The signed-in user, with a fresh cookie once an eighth of the sign-in time has passed. */
export async function renewSession(request) {
  const session = readSession(request);
  const user = await identity(request);
  if (!user) return { user: null };
  const seconds = lifetime(user), fresh = (expiry) => expiry - Date.now() > seconds * 875;
  const renewed = await transact(STATE, (state) => {
    const sessions = state?.users[session.name]?.sessions;
    // A sign-in that was ended meanwhile, for example by a password change, stays ended.
    if (!(sessions?.[session.hash] > Date.now()) || fresh(sessions[session.hash])) return { result: false };
    sessions[session.hash] = Date.now() + seconds * 1000;
    return { value: state, result: true };
  });
  return { user, ...(renewed ? { cookie: sessionCookie(session.value, seconds) } : {}) };
}

export async function signIn(name, secret, ip) {
  const state = await accounts();
  const current = state.users[name];
  const bootstrap = !current && name === 'admin1' && !state.revokedBuiltins?.includes(name);
  const limited = await loginLimit(name, ip, !!current || name === 'admin1' || name === 'admin2' || name === OWNER);
  if (limited) return { retryAfter: limited };

  const salt = current?.salt || (bootstrap ? random() : dummySalt);
  const derived = await hashPassword(secret, salt);
  const oldHash = bootstrap ? await getSetting('password-hash') : null;
  const env = bootstrap && !oldHash ? legacyPassword() : '';
  const valid = current ? match(derived, current.hash) :
    bootstrap && match(digest(secret), oldHash || (env ? digest(env) : ''));
  if (!valid) return null;

  return transact(STATE, (saved) => {
    const next = saved || empty();
    if (next.users[name]?.hash !== current?.hash || (bootstrap && next.revokedBuiltins?.includes(name))) return { result: null };
    const user = next.users[name] ||= { username: name, role: 'admin', salt, hash: derived, sessions: {} };
    return { value: next, result: newSession(user) };
  });
}

export async function signOut(request) {
  const session = readSession(request);
  if (!session) return;
  await transact(STATE, (state) => {
    const sessions = state?.users[session.name]?.sessions;
    if (!sessions || !Object.hasOwn(sessions, session.hash)) return {};
    delete sessions[session.hash];
    return { value: state };
  });
}

export async function listAccounts(actor) {
  const { users, revokedBuiltins } = await accounts();
  const list = Object.values(users).filter(row => row.role !== 'superadmin' || actor.role === 'superadmin')
    .map((row) => ({ ...safeUser(row), active: true }));
  for (const name of ['admin1','admin2']) {
    if (!users[name] && !revokedBuiltins?.includes(name)) list.push({ username: name, role: 'admin', active: false });
  }
  return list;
}

export async function activateOwner(actor, currentPassword, nextPassword, ip) {
  if (actor.username !== 'admin1' || actor.role !== 'admin') return { status: 403, error: 'Only the primary admin can activate this account' };
  const state = await accounts();
  if (state.users[OWNER]) return { status: 409, error: 'The Superadmin account is already active' };
  const limited = await loginLimit(actor.username, ip, true);
  if (limited) return { status: 429, error: 'Too many attempts. Try again later.' };
  const primary = state.users[actor.username];
  if (!primary || !match(await hashPassword(currentPassword, primary.salt), primary.hash)) {
    return { status: 403, error: 'The current admin1 password is incorrect' };
  }
  const salt = random(), hash = await hashPassword(nextPassword, salt);
  return transact(STATE, (saved) => {
    if (saved.users[OWNER] || saved.users[actor.username]?.hash !== primary.hash) {
      return { result: { status: 409, error: 'Staff accounts changed. Reload and try again.' } };
    }
    const owner = { username: OWNER, role: 'superadmin', staffId: randomUUID(), salt, hash, sessions: {} };
    saved.users[OWNER] = owner;
    record(saved, actor, 'Activated Superadmin', OWNER);
    return { value: saved, result: { user: safeUser(owner) } };
  });
}

export async function saveAccount(actor, name, secret, create, role = 'employee') {
  const salt = random(), hash = await hashPassword(secret, salt);
  return transact(STATE, (saved) => {
    const state = saved || empty();
    const current = state.users[name];
    const owner = actor.role === 'superadmin';
    const otherAdmin = name === 'admin2' && actor.username === 'admin1' && !state.revokedBuiltins?.includes(name);
    const builtin = name === 'admin1' || name === 'admin2';
    if (create && (current || name === OWNER || (builtin && (!owner || role !== 'admin')))) {
      return { result: { error: 'That username is already in use', status: 409 } };
    }
    if (!create && name !== actor.username && !otherAdmin && current?.role !== 'employee' &&
        !(owner && (current || (builtin && !state.revokedBuiltins?.includes(name))))) {
      return { result: { error: 'Choose an account you can manage', status: 403 } };
    }
    const next = {
      username: name, role: current?.role || ((otherAdmin || (owner && builtin)) ? 'admin' : role),
      staffId: current?.staffId || (current ? name : randomUUID()), discount: current?.discount === true,
      salt, hash, sessions: {}
    };
    state.users[name] = next;
    record(state, actor, create ? 'Created account' : 'Reset password', name);
    const result = name === actor.username ? newSession(next) : { user: safeUser(next) };
    return { value: state, result };
  });
}

// Forgot password: the request is authorized by a fresh click on the email sent to the owner's
// mailbox. It can only replace the password of the existing Superadmin. It never creates an
// account, changes a role, or signs anyone in. Each emailed link works once.
export async function recoverOwner(auth, token, policy, secret) {
  if (!password(secret) || secret.length < 16) return false;
  const session = await verifyOwnerRecoveryProof(auth, token, policy);
  if (!session) return false;
  // Skip the expensive derivation for a link that was already used. The transaction rechecks it.
  const snapshot = await accounts();
  if (snapshot.usedRecoveryGrants !== undefined && !Array.isArray(snapshot.usedRecoveryGrants)) return false;
  if (snapshot.usedRecoveryGrants?.includes(session)) return false;

  const salt = random(), hash = await hashPassword(secret, salt);
  return transact(STATE, state => {
    const owner = state?.users?.[OWNER];
    if (owner?.username !== OWNER || owner.role !== 'superadmin') return { result: false };
    if (state.usedRecoveryGrants !== undefined && !Array.isArray(state.usedRecoveryGrants)) return { result: false };
    const used = state.usedRecoveryGrants || [];
    if (used.includes(session)) return { result: false };
    state.users[OWNER] = { ...owner, salt, hash, sessions: {} };
    state.usedRecoveryGrants = [...used, session].slice(-50);
    record(state, { username: 'Forgot password email' }, 'Reset password', OWNER);
    return { value: state, result: true };
  });
}

export async function setEmployeeDiscount(actor, name, enabled) {
  return transact(STATE, (state) => {
    const user = state?.users[name];
    if (user?.role !== 'employee') return { result: null };
    user.discount = enabled;
    record(state, actor, enabled ? 'Allowed discounts' : 'Removed discount access', name);
    return { value: state, result: safeUser(user) };
  });
}

export async function removeAccount(actor, name) {
  return transact(STATE, (state) => {
    const target = state?.users[name];
    if (!target || target.username === actor.username || target.role === 'superadmin' ||
        (target.role !== 'employee' && actor.role !== 'superadmin')) return { result: false };
    delete state.users[name];
    if (name === 'admin1' || name === 'admin2') state.revokedBuiltins = [...new Set([...(state.revokedBuiltins || []), name])];
    record(state, actor, 'Revoked account', name);
    return { value: state, result: true };
  });
}
