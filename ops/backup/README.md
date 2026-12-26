# Independent disaster recovery (no paid service required)

The existing Superadmin daily snapshots are convenient but live in the same production project. This runbook keeps encrypted copies in a separate account and avoids consuming the Supabase storage quota with another redundant copy.

## Configure once

1. Install PostgreSQL client tools (match the source server major version), Python 3.11+, rclone and restic from their official distributions on your trusted computer (or Linux/WSL). Use an encrypted system drive for scratch data. Make a separate Google account with MFA and enough space. Google storage has a shared free quota; monitor it.
2. Configure an rclone Google Drive remote `sama-drive` using its OAuth setup. Configure a second, S3-compatible remote `sama-s3` for the Supabase Storage project using its S3 endpoint and dedicated credentials. Use the least privilege the provider supports; do not publish the credentials. The script only reads the source remote.
3. Create a database login permitted to read the application tables, or securely use the direct Postgres/session-pooler connection from Supabase. Set `SAMA_SOURCE_REVISION` to the current production Git commit (record deployment revision in the password-manager/runbook separately if unknown), `SAMA_DATABASE_URL`, `SAMA_STORAGE_REMOTE=sama-s3:`, `RESTIC_REPOSITORY=rclone:sama-drive:SamaBackups`, and `RESTIC_PASSWORD` through a local password manager/private environment. The database dump is sensitive; no files or logs go in GitHub.
4. Initialize the encrypted repository once: `restic init`. Save the recovery password separately in two secure locations. Run `bash ops/backup/backup.sh` and validate the first snapshot. No billing or paid storage is required while inside existing free quotas.
5. Schedule the script daily on an existing always-on machine (Task Scheduler/cron), and an additional run at closing time when possible. Configure failure notifications and monitor missed runs. For private GitHub Actions, copy this directory and the private workflow template into a **separate private repository**, configure the secrets there, and disable paid overages. Never use production secrets in this public source repository.

The script creates a consistent logical database dump, restores the prior encrypted media view, downloads only changed media, checks source file sizes, creates a SHA-256 manifest, copies the snapshot off-site and checks restic repository metadata. Photos and database are not one atomic snapshot; pause catalogue changes during the weekly recovery capture when practical, and check image references after restore. Storage egress counts against the free tier; review monthly usage and avoid unnecessary repeated transfers.

## Retention

After at least two verified independent backups, preview retention with `restic forget --host sama-production --tag sama-store --group-by host,tags --keep-daily 30 --keep-weekly 8 --keep-monthly 12 --dry-run`. Then, after reviewing the list, remove `--dry-run` and add `--prune` if space requires it. Keep a separately encrypted USB copy of the restic repository weekly, detached after backup. Keep the source code in GitHub and a local Git clone. Keep deployment credentials and configuration in a separate password manager, never in an unencrypted backup.

## Monthly recovery drill

- Restore a chosen snapshot to a new encrypted scratch directory: `restic restore latest --host sama-production --tag sama-store --target ./restore-test --verify`.
- Locate the restored `manifest.json` and run `python3 ops/backup/verify.py /path/to/restored/sama-store`. Run `pg_restore --list` on `store.dump` to check the database archive.
- Create a dedicated empty Supabase test project (or an isolated local Supabase installation). Apply the matching `supabase/schema.sql` from the archived Git revision. Check the destination URL against the source; never run restore against production. Restore the public-schema data with `pg_restore --data-only --no-owner --no-privileges --exit-on-error --single-transaction` using the destination database connection. Restore files to the matching isolated storage buckets using rclone copy (not sync), preserving names. Reset all staff session records and rotate secrets in the test environment. Never enable public ordering against the restored records.
- Compare product, sales, order, stock and staff counts, test authorized sign-in, representative photos, a test sale, returns and receipt generation. Record the recovery time and last transaction recovered. Only switch production DNS/configuration after a separately approved disaster recovery and inventory reconciliation.

For a database wider than the application public schema (extra extensions, auth, vault, custom roles), add the relevant official Supabase CLI/schema backup and secret recovery procedures; the current Sama application stores its business records in public tables.
