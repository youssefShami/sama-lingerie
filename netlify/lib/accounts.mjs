import { createHash, randomBytes, randomUUID, scrypt as derive, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { getSetting, transact } from './db.mjs';
import { encodeBase32, makeTotpSecret, verifyTotp, makeRecoveryCodes, recoveryHash } from './totp.mjs';

const STATE = 'accounts-v1';
export const OWNER = 'superadmin';
export const isAdmin = (user) => user?.role === 'admin' || user?.role === 'superadmin';
const COOKIE = '__Secure-sama-session';
const TTL = 8 * 60 * 60;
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
  canDiscount: isAdmin(user) || user.discount === true, ...(user.role === 'superadmin' ? { mfaEnabled: !!user.mfa } : {})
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
  if (username(name) && /^[a-f0-9]{64}$/.test(key || '')) return { name, hash: digest(key) };
};

export function sessionCookie(value = '') {
  return `${COOKIE}=${value}; Max-Age=${value ? TTL : 0}; Path=/api; HttpOnly; Secure; SameSite=Strict`;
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
  user.sessions[digest(key)] = now + TTL * 1000;
  return { user: safeUser(user), cookie: sessionCookie(user.username + ':' + key) };
}

export async function signIn(name, secret, ip, code) {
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
    if (user.mfa && !consumeFactor(user.mfa, code)) return { result: { mfaRequired: true } };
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
      salt, hash, sessions: {}, ...(current?.mfa ? { mfa: current.mfa } : {})
    };
    state.users[name] = next;
    record(state, actor, create ? 'Created account' : 'Reset password', name);
    const result = name === actor.username ? newSession(next) : { user: safeUser(next) };
    return { value: state, result };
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

function consumeFactor(mfa, code) {
  if (typeof code !== 'string') return false;
  const step = verifyTotp(mfa.secret, code, mfa.lastStep);
  if (step !== null) { mfa.lastStep = step; return true; }
  if (!/^[a-f0-9]{24}$/.test(code)) return false;
  const hash = recoveryHash(code), index = mfa.recovery.indexOf(hash);
  if (index < 0) return false;
  mfa.recovery.splice(index, 1); return true;
}
export async function manageMfa(actor, action, secret, code, ip) {
  if (actor.role !== 'superadmin' || actor.username !== OWNER) return { error:'Access denied',status:403 };
  if (typeof secret !== 'string' || !secret || secret.length > 128) return {error:'Enter your current password',status:400};
  const limited = await loginLimit(actor.username, ip, true);
  if (limited) return {error:'Too many attempts. Try again later.',status:429};
  const current = (await accounts()).users[actor.username];
  if (!current || !match(await hashPassword(secret,current.salt),current.hash)) return {error:'Current password is incorrect',status:403};
  return transact(STATE, state => {
    const user = state?.users[actor.username];
    if (!user || user.hash !== current.hash) return {result:{error:'Account changed. Sign in again.',status:409}};
    if (action === 'mfa-begin') {
      if (user.mfa) return {result:{error:'Two-factor authentication is already enabled',status:409}};
      const key=makeTotpSecret(); user.mfaPending={secret:key, expires:Date.now()+600000};
      return {value:state,result:{secret:encodeBase32(Buffer.from(key,'hex'))}};
    }
    if (action === 'mfa-enable') {
      const pending=user.mfaPending;
      if (user.mfa || !pending || pending.expires<Date.now()) return {result:{error:'Start a new enrollment',status:409}};
      const step=verifyTotp(pending.secret,code);
      if (step===null) return {result:{error:'Enter the current authenticator code',status:400}};
      const recoveryCodes=makeRecoveryCodes();
      user.mfa={secret:pending.secret,lastStep:step,recovery:recoveryCodes.map(recoveryHash)};
      delete user.mfaPending; user.sessions={}; record(state,actor,'Enabled two-factor authentication',actor.username);
      return {value:state,result:{...newSession(user),recoveryCodes}};
    }
    if (action === 'mfa-disable') {
      if (!user.mfa || !consumeFactor(user.mfa,code)) return {result:{error:'Authenticator or unused recovery code required',status:403}};
      delete user.mfa; delete user.mfaPending; user.sessions={}; record(state,actor,'Disabled two-factor authentication',actor.username);
      return {value:state,result:newSession(user)};
    }
    return {result:{error:'Invalid operation',status:400}};
  });
}
