# Release checks
The GitHub Actions workflow runs existing server-side regression tests, builds
the Cloudflare assets and Supabase Edge function, and adds two independent jobs:

- **Browser**: Chromium desktop, Chromium mobile viewport, and WebKit mobile
  viewport. The test uses a loopback server with a synthetic catalogue,
  synthetic checkout and tracking responses, and no production credentials.
  This tests the browser code, not a real browser-to-production checkout. The suite also
  verifies that demo products are not rendered during an API outage, the launch pause
  disables order buttons, and inventory outages prevent checkout until a retry succeeds.
- **Recovery**: disposable PostgreSQL 16 service and a temporary local rclone
  remote. It runs the real restic backup script twice, restores the database
  and both storage directories, verifies hashes, checks restored stock and
  order records, and tests rejection of a corrupted photo.

Local browser reproduction after installing Playwright browsers:
```sh
npm ci
npx playwright install --with-deps chromium webkit
SAMA_ADMIN_PATH=sama-studio-000000000000000000000000 SAMA_BUILD_TARGET=cloudflare node deploy-stage.mjs
node ops/qa/browser-smoke.mjs
```

Run the recovery job only with the disposable CI service container. Never
reuse live database credentials for automated tests. The remote Google Drive
backup still requires private configuration and a real isolated restore drill;
these synthetic tests do not prove that an actual production backup exists.
