# Forgot password for Superadmin

Staff passwords are stored only as salted hashes, so a lost password cannot be read back. **Forgot password?** on the dashboard sign-in screen emails a one-time link to the store owner's mailbox. Opening it lets the owner choose a new Superadmin password.

## How it works

1. Press **Forgot password?** on the sign-in screen. The server asks Supabase Auth to email a one-time link to the mailbox in `SAMA_RECOVERY_EMAIL`. The browser cannot choose the address or where the link leads.
2. Open the link within 15 minutes. It leads to the private `/recovery` page of the dashboard.
3. Enter a new password of at least 16 characters. The server checks with Supabase that the link was opened by the owner mailbox, just now, by email link (a password or social sign-in is refused), then replaces the Superadmin password, signs Superadmin out everywhere and records "Reset password" by "Forgot password email" in the staff account history.

It only changes the existing Superadmin. It never creates an account, changes a role or signs anyone in. Each link works once. Requests are limited to 3 per visitor per 15 minutes and 6 per hour in total, and password attempts to 5 per 5 minutes.

**Anyone who can read the owner mailbox can take over Superadmin.** Protect that mailbox with a strong password and two-step verification.

## Switching it on

It is off until all of this is in place.

1. **Supabase → Authentication → Users:** add a user for the owner email with "Auto Confirm User" on. Give it a long random password that nobody keeps; it is never used, and a password sign-in cannot reset anything.
2. **Supabase → Authentication → URL Configuration:** add the exact page to the redirect allow list: `https://<store address>/<private dashboard path>/recovery`.
3. **Supabase → Edge Functions → Secrets:** set `SAMA_RECOVERY_ENABLED` to `true`, `SAMA_RECOVERY_EMAIL` to the owner email, and `SAMA_RECOVERY_CALLBACK` to the same exact page as in step 2. `SAMA_PRODUCTION_ORIGIN` must already be the store address.
4. Deploy the `sama` Edge Function and the website from the same revision.

To switch it off, remove `SAMA_RECOVERY_ENABLED`.

## Limits

- Supabase's built-in email sender allows only a few emails an hour and delivers only to members of the Supabase organisation. That fits a single owner mailbox. Any other recipient needs custom SMTP in Supabase.
- Branch previews are read-only and cannot send the email.
- Store backups do not include Supabase Auth users. After restoring into a new Supabase project, repeat steps 1 to 3.

## Tests

    npm ci
    npm test
