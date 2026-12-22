# Sama Cloudflare and Supabase migration

This branch keeps the storefront and register from the tested Netlify release. Cloudflare Pages serves the HTML and assets. Its API relay sends signed, same-origin requests to a Supabase Edge Function. Supabase keeps the protected application tables, public product images and private backup archives. The relay defaults to read-only access for store operations.

## Isolated preview

1. Provision a fresh Supabase Free project and apply `supabase/schema.sql`. The `images` bucket holds public product media. The `sama-backups` bucket and backup job records are private.
2. Run `node cloudflare-migration/stage-edge.mjs`. Deploy the `sama` function from the staged workdir. Configure `SAMA_PROXY_KEY`, `SAMA_SCHEDULE_KEY`, `SAMA_ALLOWED_HOSTS`, and `SAMA_PRODUCTION_ORIGIN` in Supabase. The relay secret authenticates the gateway. The app checks staff sessions and roles on each protected route.
3. Run `SAMA_BUILD_TARGET=cloudflare node deploy-stage.mjs` and deploy `dist-site` with its Pages Functions. Set `SAMA_EDGE_URL` to the complete Edge Function endpoint, and `SAMA_PROXY_KEY` to the same secret as Supabase. Keep `SAMA_WRITE_MODE` disabled on any preview carrying production data.
4. Export the existing app with `node cloudflare-migration/transfer.mjs export <private-directory>`. Run the corresponding `import` with `SUPABASE_URL` and `SUPABASE_SERVICE_KEY` set for the new project. The importer checks for an empty destination. Keep the export outside the Git tree and public deploy directory.
5. Test on an isolated copy. Verify sign-in and roles, a stock reservation followed by payment, a receipt and PDF, product images and a recovery point. In Supabase Vault, add `sama_backup_endpoint` with the full Edge Function URL and `sama_backup_schedule_key` with the value of `SAMA_SCHEDULE_KEY`. Apply `cloudflare-migration/schedule.sql` to register the six-hour job. Verify a scheduled run and a backup restore. Review storage use, including the 30-day history.

## Production cutover

Take a final snapshot with the original checkout paused and reconcile inventory, pending orders and the latest paid sale. Enable `SAMA_WRITE_MODE=enabled` on the selected public hostname once the final import and verification pass. Preserve the old receipt URLs through a redirect that keeps `/r/` paths and the original receipt signatures. Keep both deployments' staff-only data out of previews and maintain a rollback copy. Set `SAMA_PUBLIC_ORIGIN` when staging a production build so canonical URLs and the sitemap point to the new public hostname.
