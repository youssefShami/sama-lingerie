/* Provider enrollment, MFA verification and limited account recovery.
   The server-side recovery window is disabled by default. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const status = message => { $('recoveryStatus').textContent = message; };
  let client, factorId;
  let session, recoveryEnabled = false;
  const callbackURL = () => location.origin + location.pathname;
  function clearProofURL() {
    if (location.hash || location.search) history.replaceState(null, '', location.pathname);
  }
  async function prepareAuthenticator() {
    const { data, error } = await client.auth.mfa.listFactors();
    if (error) throw new Error('Unable to check your authenticator.');
    const verified = data.totp?.find(factor => factor.status === 'verified');
    if (verified) {
      factorId = verified.id;
      $('recoveryMfaInstruction').textContent = 'Enter a current code from your existing authenticator.';
    } else {
      const { data: enrolled, error: enrollError } = await client.auth.mfa.enroll({
        factorType: 'totp', friendlyName: 'Sama owner recovery'
      });
      if (enrollError) throw new Error('Unable to enroll your authenticator.');
      factorId = enrolled.id;
      const qr = enrolled.totp?.qr_code;
      if (typeof qr !== 'string' || !/^data:image\/svg\+xml(?:;[^,]*)?,/.test(qr)) throw new Error('Authenticator QR code is unavailable.');
      $('recoveryQr').src = qr;
      $('recoveryQr').hidden = false;
      $('recoveryMfaInstruction').textContent = 'Scan the QR code with your authenticator app and enter the current code.';
    }
    $('recoveryEmailForm').hidden = true;
    $('recoveryMfaForm').hidden = false;
  }

  $('recoveryEmailForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (!client) return;
    const button = event.currentTarget.querySelector('button');
    button.disabled = true;
    try {
      const { error } = await client.auth.signInWithOtp({
        email: $('recoveryEmail').value.trim(),
        options: { shouldCreateUser: false, emailRedirectTo: callbackURL() }
      });
      if (error) throw new Error('Verification could not be started. Contact the project owner.');
      status('If the recovery identity is registered, check your email for the verification link.');
    } catch (error) { status(error.message); }
    finally { button.disabled = false; }
  });

  $('recoveryMfaForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (!client || !factorId) return;
    const button = event.currentTarget.querySelector('button');
    button.disabled = true;
    try {
      const { error } = await client.auth.mfa.challengeAndVerify({
        factorId, code: $('recoveryMfaCode').value.trim()
      });
      $('recoveryMfaCode').value = '';
      if (error) throw new Error('Verification unsuccessful. Try a new authenticator code.');
      $('recoveryMfaForm').hidden = true;
      $('recoveryQr').removeAttribute('src');
      $('recoveryQr').hidden = true;
      const current = await client.auth.getSession();
      session = current.data?.session;
      if (current.error || !session?.access_token) throw new Error('Verification session expired.');
      const configResult = await fetch('/api/recovery-config', { credentials: 'same-origin', cache: 'no-store' });
      recoveryEnabled = configResult.ok && (await configResult.json()).recoveryEnabled === true;
      $('recoveryVerified').hidden = recoveryEnabled;
      $('recoveryResetForm').hidden = !recoveryEnabled;
      status('Authenticator verified. No staff credentials have changed.');
    } catch (error) { status(error.message); }
    finally { button.disabled = false; }
  });

  $('recoveryResetForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (!client || !session?.access_token || !recoveryEnabled) return;
    const primary = $('primaryNew').value, owner = $('ownerNew').value;
    if (primary !== $('primaryRepeat').value || owner !== $('ownerRepeat').value || primary === owner) {
      status('Passwords must be different and the repeated password must match.');
      return;
    }
    const button = event.currentTarget.querySelector('button');
    button.disabled = true;
    try {
      const response = await fetch('/api/recovery-config', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ proof: session.access_token, admin1: primary, superadmin: owner })
      });
      if (!response.ok || !(await response.json()).ok) throw new Error('Recovery did not complete. The window may be expired.');
      for (const id of ['primaryNew', 'primaryRepeat', 'ownerNew', 'ownerRepeat']) $(id).value = '';
      $('recoveryResetForm').hidden = true;
      session = null;
      recoveryEnabled = false;
      status('Both passwords were changed. Existing staff sessions for these two accounts were revoked. Return to the dashboard to sign in.');
      await client.auth.signOut().catch(() => {});
    } catch (error) { status(error.message); }
    finally { button.disabled = false; }
  });

  async function start() {
    try {
      const response = await fetch('/api/recovery-config', { credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) throw new Error('Owner recovery setup is not enabled.');
      const config = await response.json();
      if (!config.enabled || typeof config.url !== 'string' || typeof config.publicKey !== 'string' ||
          !window.supabase?.createClient) throw new Error('Owner recovery setup is not available.');
      recoveryEnabled = config.recoveryEnabled === true;
      client = window.supabase.createClient(config.url, config.publicKey, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: true, flowType: 'implicit' }
      });
      const result = await client.auth.getSession();
      clearProofURL();
      session = result.data?.session;
      if (result.error) throw new Error('Verification could not be completed.');
      if (!session) {
        $('recoveryEmailForm').hidden = false;
        status('Use the configured recovery email to verify your identity.');
      } else {
        status('Email verification received. Verify your authenticator next.');
        await prepareAuthenticator();
      }
    } catch {
      clearProofURL();
      status('Owner recovery setup is not available. No staff credentials have changed.');
    }
  }
  start();
})();
