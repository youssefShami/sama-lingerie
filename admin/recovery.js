/* Forgot password for Superadmin: request the reset email, then set a new password after
   opening the emailed link. The link's one-time proof arrives in the address fragment, is
   kept in memory only, and is removed from the address bar straight away. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const status = message => { $('recoveryStatus').textContent = message; };
  const API = '/api/recovery-config';
  const post = body => fetch(API, {
    method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
  });

  const fragment = new URLSearchParams(location.hash.slice(1));
  let proof = fragment.get('access_token') || '';
  const linkFailed = fragment.has('error') || fragment.has('error_code');
  if (location.hash || location.search) history.replaceState(null, '', location.pathname);

  async function sendEmail(button) {
    button.disabled = true;
    try {
      const response = await post({ action: 'email' });
      if (response.status === 429) throw new Error('Too many requests. Wait 15 minutes and try again.');
      if (!response.ok) throw new Error('The reset email could not be sent. Try again later.');
      status('Reset email sent. Open the link in the owner inbox within 15 minutes.');
    } catch (error) { status(error.message); }
    finally { button.disabled = false; }
  }

  $('recoveryEmailForm').addEventListener('submit', event => {
    event.preventDefault();
    sendEmail(event.currentTarget.querySelector('button'));
  });

  $('recoveryResetForm').addEventListener('submit', async event => {
    event.preventDefault();
    const password = $('ownerNew').value;
    if (password.length < 16) return status('Use at least 16 characters.');
    if (password !== $('ownerRepeat').value) return status('The two passwords do not match.');
    const button = event.currentTarget.querySelector('button');
    button.disabled = true;
    try {
      const response = await post({ proof, password });
      if (response.status === 429) throw new Error('Too many attempts. Wait 5 minutes and try again.');
      if (!response.ok) {
        proof = '';
        $('recoveryResetForm').hidden = true;
        $('recoveryEmailForm').hidden = false;
        throw new Error('This link has expired or was already used. Request a new reset email.');
      }
      proof = '';
      $('ownerNew').value = $('ownerRepeat').value = '';
      $('recoveryResetForm').hidden = true;
      status('Password changed. Superadmin was signed out on every device. Go back to the dashboard and log in.');
    } catch (error) { status(error.message); }
    finally { button.disabled = false; }
  });

  async function start() {
    let available = false;
    try { available = (await fetch(API, { credentials: 'same-origin', cache: 'no-store' })).ok; } catch { /* offline */ }
    if (!available) return status('Password recovery is not available right now. Nothing was changed.');
    if (proof) {
      $('recoveryResetForm').hidden = false;
      status('Email confirmed. Choose a new Superadmin password of at least 16 characters.');
      $('ownerNew').focus();
    } else {
      $('recoveryEmailForm').hidden = false;
      status(linkFailed ? 'That link has expired or was already used. Request a new reset email.'
        : 'A reset link will be sent to the store owner’s email address.');
    }
  }
  start();
})();
