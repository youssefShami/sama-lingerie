# Sama Lingerie — launch checklist

The site remains on Cloudflare Pages + Supabase + GitHub. Do not introduce a paid plan
or deploy to the legacy hosting provider. Keep online checkout paused until the
store has been independently recovered and the actual catalogue is ready.

## 1. Disaster recovery (required before deployment)

- [ ] In the private [backup repository](https://github.com/youssefShami/sama-private-backups),
  configure the dedicated read-only PostgreSQL role and narrowly scoped storage identity.
  Store credentials only as encrypted repository secrets, not in this public repository.
- [ ] Connect the dedicated Google Drive remote, use a strong independent restic passphrase,
  and keep two secure recovery copies. Confirm the available storage and the Actions budget
  are sufficient; disable paid overages.
- [ ] Record the **actual deployed source revision**, not simply the latest Git commit.
- [ ] Run the private repository's database-test workflow; it must restore a real dump
  into a disposable local PostgreSQL cluster and never contact production as a restore destination.
- [ ] Initialize the off-site encrypted repository, capture both storage buckets and the database,
  then restore the capture, verify every file and complete the isolated database restore.
- [ ] Enable the daily schedule only after successful recovery and budget verification.
  Keep an independently encrypted offline USB copy and review failed/missed backup runs.
- [ ] Keep the previous Cloudflare deployment ID and prior Supabase Edge revision for code rollback.

**A same-account snapshot or a synthetic CI fixture is not the independent production backup.**

## 2. Production catalogue and store settings (required before opening online orders)

- [ ] Replace demo listings and promo cards with the actual catalogue, roughly 150 products.
  Do not permanently delete or reset the demo until the independent backup is verified.
- [ ] Check each published product has real photos, the correct English and Arabic names,
  US-dollar price, size/color options, category and valid available stock.
- [ ] Count every saleable product, including size and color where relevant. Uncounted
  products cannot be purchased online. Check barcodes and optional costs for POS items.
- [ ] Review the homepage collection destinations, offer dates, shop WhatsApp and Instagram,
  delivery coverage and fee, Saida free-delivery rule, and the cash-on-delivery wording.
- [ ] Verify exchange-rate configuration, returns/exchange policy, customer privacy notice,
  contact details and any terms that the business approves before collecting customer data.
- [ ] Review employee/admin roles, remove unused staff accounts, use strong unique passwords,
  and enroll Superadmin MFA when practical. Do not share staff login or recovery secrets.

## 3. Verify the release in isolation

- [ ] All GitHub checks pass: server regression tests, browser tests and synthetic recovery drill.
- [ ] Deploy the staged backend to an isolated test environment; use isolated credentials and data
  for mutations. Keep the public Cloudflare preview write-disabled if it uses production data.
- [ ] Verify desktop, actual Android and iPhone: category filters, photos, cart, online orders,
  stock exhaustion, tracking, receipts, WhatsApp, Arabic/RTL, and mobile access to the admin.
- [ ] Verify the admin order pause, checkout gate and existing receipt retry in isolated tests.
  Verify employee POS and login are unaffected by the online order switch.
- [ ] Confirm the live storefront URL, TLS, canonical origin, delivery and receipt links.
  Check no privileged secrets or dashboard credentials are present in public assets or logs.
- [ ] Deploy the matching website and Edge Function revisions only after the preceding gates
  are satisfied. Smoke-test production using read-only requests and the admin's normal login;
  keep checkout paused until the real catalogue and delivery configuration are confirmed.

## 4. Open the shop

1. Open **Admin → Settings → Online orders**. Check the final catalogue and stock again.
2. Type `LAUNCH` and save to enable online orders. The server rejects new orders until
   this setting is explicitly enabled, and the storefront no longer displays packaged demo
   products when the live catalogue API is unavailable.
3. Verify the setting and customer storefront in both languages, then announce the launch.
4. If there is an issue, pause online orders in the same setting. Existing tracking,
   receipt retries and employee POS remain available. Full catalogue restores, imports and demo resets pause
   new online orders; do not use a destructive restore as the first response to a code regression.

After launch, check backup success and order/stock reconciliation regularly. Review egress,
storage and Actions free quotas; run a meaningful isolated restore at least monthly.
