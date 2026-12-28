# Owner account recovery (design review; disabled)

The existing staff accounts use application-managed authentication rather than Supabase Auth. Losing every privileged staff password currently requires a separately verified recovery process. This change supplies a **fail-closed identity check only**. It does not expose a recovery route, create any staff session, write credentials, change permissions or alter production.

## Required safeguards before enabling recovery

- Confirm the recovery email with the authenticated infrastructure owner and provision a dedicated Supabase Auth identity; do not reuse an integration/service account.
- Configure an exact HTTPS recovery callback and test verification emails in an isolated Supabase project. Do not broadly allow redirect URLs or redirect recovery links to a developer's localhost.
- Require an enrolled and verified TOTP factor; verify the owner's identity with Supabase Auth on the server and validate the token for the configured project. Email access alone must not authorize privileged recovery.
- Configure the immutable provider user ID and a short, explicitly approved recovery window server-side. No settings controlled by a browser, user profile metadata, or client-supplied role may grant recovery authority.
- Upgrade and verify compatibility of the Supabase Auth SDK if its installed version does not expose provider verification of claims.
- Integrate this policy into a reviewed, rate-limited, single-use recovery flow. The transaction must preserve existing roles and staff identifiers, invalidate old sessions, and record an audit event. Do not add a generic administrator password override.
- Require the owner to choose separate strong passwords through a secure form. Do not email passwords, record plain-text credentials in query history, or expose service keys to the frontend.
- Stage and test the complete flow and rollback path, including concurrent attempts, replay, incorrect identity, expiry, lost MFA, provider failures, account lockouts, and unaffected inventory/orders.
- Obtain owner approval for the production identity binding and deployment. Leave recovery disabled until verification and end-to-end testing succeed; disable the recovery window immediately after use.

## Status

The policy can be tested locally with mocked provider responses. It has not been integrated into the authentication API and does not recover existing accounts by itself.

    node --test test/recovery-policy.test.mjs
