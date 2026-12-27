import { json, identity, isAdmin, unauthorized, forbidden, sameOrigin, invalidBody } from '../lib/api.mjs';
import { signIn, signOut, sessionCookie, listAccounts, saveAccount, removeAccount, setEmployeeDiscount, username, password, activateOwner, accountDiagnostics, OWNER, manageMfa } from '../lib/accounts.mjs';
import { readJSON } from '../lib/validation.mjs';

export default async (req, context) => {
  if (!sameOrigin(req)) return forbidden();
  if (req.method === 'GET') {
    const user = await identity(req);
    if (new URL(req.url).searchParams.has('accounts')) {
      if (!user) return unauthorized();
      if (!isAdmin(user)) return forbidden();
      const canActivateOwner = user.username === 'admin1' && !(await accountDiagnostics()).ownerActive;
      return json({ accounts: await listAccounts(user), canActivateOwner });
    }
    return json({ user });
  }

  if (req.method === 'POST') {
    let body;
    try { body = await readJSON(req, 2048); } catch (error) { return invalidBody(error); }
    if (body.action === 'logout') {
      await signOut(req);
      return json({ ok: true }, 200, { 'set-cookie': sessionCookie() });
    }
    const name = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
    if (!username(name) || typeof body.password !== 'string' || !body.password.length || body.password.length > 128) {
      return json({ error: 'Sign-in unsuccessful' }, 401);
    }
    const result = await signIn(name, body.password, context?.ip, body.code);
    if (result?.retryAfter) return json({ error: 'Too many attempts. Try again later.' }, 429, { 'retry-after': String(result.retryAfter) });
    if (result?.mfaRequired) return json({error:'Authenticator or recovery code required',code:'mfa_required'},401);
    return result ? json({ user: result.user }, 200, { 'set-cookie': result.cookie }) : json({ error: 'Sign-in unsuccessful' }, 401);
  }

  const actor = await identity(req);
  if (!actor) return unauthorized();
  if (!isAdmin(actor)) return forbidden();
  if (req.method !== 'PUT' && req.method !== 'DELETE') return json({ error: 'Method not allowed' }, 405);

  let body;
  try { body = await readJSON(req, 2048); } catch (error) { return invalidBody(error); }
  if (req.method === 'PUT' && ['mfa-begin','mfa-enable','mfa-disable'].includes(body.action)) {
    const result = await manageMfa(actor,body.action,body.password,body.code,context?.ip);
    if (result.error) return json({error:result.error},result.status);
    const {cookie,...data}=result; return json(data,200,cookie ? {'set-cookie':cookie} : {});
  }
  if (req.method === 'PUT' && body.action === 'activate-owner') {
    if (!password(body.password) || body.password.length < 16 ||
        typeof body.currentPassword !== 'string' || !body.currentPassword || body.currentPassword.length > 128 ||
        body.currentPassword === body.password) {
      return json({ error: 'Enter your current admin password and a new Superadmin password of at least 16 characters' }, 400);
    }
    const result = await activateOwner(actor, body.currentPassword, body.password, context?.ip);
    return result.error ? json({ error: result.error }, result.status) : json({ ok: true, user: result.user }, 201);
  }
  const name = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
  if (!username(name)) return json({ error: 'Enter a valid username' }, 400);
  if (req.method === 'DELETE') return (await removeAccount(actor, name)) ? json({ ok: true }) : json({ error: 'Account is unavailable to revoke' }, 404);
  if (body.action === 'set-discount') {
    if (typeof body.enabled !== 'boolean') return json({ error: 'Choose whether discounts are allowed' }, 400);
    const user = await setEmployeeDiscount(actor, name, body.enabled);
    return user ? json({ ok: true, user }) : json({ error: 'Employee account not found' }, 404);
  }
  const create = body.action === 'create' || body.action === 'create-admin';
  if (body.action === 'create-admin' && actor.role !== 'superadmin') return forbidden();
  if (!password(body.password) || (name === OWNER && body.password.length < 16) || (!create && body.action !== 'set-password')) {
    return json({ error: name === OWNER ? 'Use a password of 16 to 128 characters' : 'Use a password of 12 to 128 characters' }, 400);
  }
  const result = await saveAccount(actor, name, body.password, create, body.action === 'create-admin' ? 'admin' : 'employee');
  if (result.error) return json({ error: result.error }, result.status);
  return json({ ok: true, user: result.user }, 200, result.cookie ? { 'set-cookie': result.cookie } : {});
};

export const config = { path: '/api/auth' };
