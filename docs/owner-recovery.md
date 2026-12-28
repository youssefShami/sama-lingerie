# Owner account recovery (staged, disabled by default)

Sama's staff accounts are application-managed and the original passwords cannot be read from their salted password hashes. The recovery flow is separate from ordinary staff authentication. It only changes the credentials of the existing primary administrator and existing Superadmin after verified Supabase Auth identity and recent multifactor authentication. It never creates a staff account, changes a role, or issues an application login session.

## Deployment gate

Do not activate recovery on a live store until a complete isolated integration test has passed with real provider email verification, authenticator enrollment, and verified token claims. Test using synthetic accounts and non-production data. Keep the public account creation option disabled for the recovery identity and do not reuse an integration account.

- Provision a dedicated owner recovery identity through the Supabase Auth administrative console. The owner must verify the email and enroll their own authenticator; email access alone must not authorize a reset.
- Configure the exact HTTPS private recovery-page callback, not a wildcard and not localhost. Only the recovery page's content security policy may connect to the exact Auth project origin. Set the corresponding build-time recovery auth origin.
- The setup page is unavailable until explicitly enabled by server configuration, at the configured production origin. The browser receives only public provider configuration; never supply a service key or a backup password.
- Once the owner identity is independently verified and MFA enrollment confirmed, a project operator may approve a one-time, bounded recovery window explicitly mapped to that provider user ID and email. The window is disabled by default.
- Forgot password defaults to superadmin. Selecting admin1 as well requires two different strong passwords. The operation validates the verified identity and a recently verified TOTP factor, rejects expired windows and replay, applies rate limiting, updates only the selected existing credential records atomically through the existing application data transaction, revokes their old sessions, and records the action. It doesn't log or email plaintext passwords.
- Immediately close the recovery window and disable enrollment after use. Verify new staff logins, review access audit records and validate orders, stock and the last recovery point.
- Preserve the pre-change deployment and backup. Never restore stale stock, orders, sales or staff sessions merely to recover a password.

## Status

The provider policy, one-time window, recovery screen, and restricted application transaction are implemented in this draft. Automated tests use synthetic provider responses and account records. No production recovery identity, recovery window, redirect, or deployment has been enabled. An actual owner must perform the email and authenticator verification; the test suite cannot substitute for that proof.

    npm ci
    npm test

## Email delivery

Set SAMA_RECOVERY_EMAIL on the server to the independently verified owner mailbox and SAMA_RECOVERY_CALLBACK to the exact HTTPS recovery URL ending in /recovery (without .html). Add that exact URL to the Auth redirect allowlist. The request accepts no email or redirect from the browser. Delivery uses the public provider client with signups disabled. The owner must also verify the authenticator and the operator must enable the short recovery window. Sending an email does not open that window.
