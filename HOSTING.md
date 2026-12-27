# Sama Lingerie hosting and recovery

The storefront runs on Cloudflare Pages. The application API runs in a Supabase Edge Function; Supabase Postgres and Storage hold the store records and photos. GitHub holds the source revision. No paid hosting or Netlify service is required while usage stays inside the selected free quotas.

## Deploy safely

Follow [the launch checklist](LAUNCH.md). New online orders are paused by default until an admin
explicitly enables them after the real catalogue, recovery, stock and delivery checks.

- Run `npm ci` and `npm test` on Node 24.
- Build the public site using `SAMA_BUILD_TARGET=cloudflare node deploy-stage.mjs`. Preserve the existing encrypted `SAMA_ADMIN_PATH` setting so staff links remain valid.
- Stage the Edge Function with `node cloudflare-migration/stage-edge.mjs <private-staging-directory>`. Deploy the staged `sama` function to a separate Supabase test project first. Review its protected configuration; do not copy production secrets into a preview.
- Cloudflare Pages previews with production data must use `SAMA_WRITE_MODE=disabled`. Use an isolated database and isolated secrets for write testing. A production rollout must deploy matching API and storefront versions, and check that staff login, checkout, payment idempotency, stock reservations, receipt files, account roles and backup recovery work.
- Keep the prior deployment ID and an independent verified backup. In a regression, roll back code before considering data rollback. Never rewind paid sales or inventory without reconciliation.

## Domain

Use the existing `sama-lingerie.pages.dev` address until a branded domain is purchased. Configure the custom domain in the Cloudflare Pages dashboard and use its DNS/TLS instructions. Set `SAMA_PUBLIC_ORIGIN` to the HTTPS origin and regenerate the canonical links, sitemap and Open Graph metadata. Existing public receipt redirect links should be kept until their seven-day validity ends. Do not point customers back to the legacy host.

## Backups

See [Independent disaster recovery](ops/backup/README.md) for a free encrypted off-site copy, retention, USB copy and a monthly recovery drill. The internal Superadmin backup center is useful for catalogue recovery, but it is not independent of the production database account. Keep service credentials, encryption passwords and account recovery codes in a password manager with secure offline recovery.

Check Supabase storage/database/egress quotas and the independent storage quota regularly; free services can restrict use when their quota is reached. If the business needs stronger availability or more capacity, review the actual measured usage before changing plans.
