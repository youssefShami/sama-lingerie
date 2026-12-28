/* "Forgot password?" on the sign-in screen: one press emails the Superadmin reset link
   to the store owner's mailbox. The address is set on the server and never sent from here. */
(() => {
  'use strict';
  const button = document.getElementById('forgotBtn'), note = document.getElementById('forgotNote');
  if (!button || !note) return;
  const say = message => { note.textContent = message; note.hidden = false; };
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      const response = await fetch('/api/recovery-config', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'email' })
      });
      if (response.status === 202) say('Reset email sent to the store owner. Open the link within 15 minutes to choose a new Superadmin password.');
      else if (response.status === 429) say('Too many requests. Wait 15 minutes and try again.');
      else if (response.status === 404) say('Password recovery is not switched on for this store.');
      else say('The reset email could not be sent. Try again later.');
    } catch { say('No connection. Check the internet and try again.'); }
    finally { setTimeout(() => { button.disabled = false; }, 5000); }
  });
})();
