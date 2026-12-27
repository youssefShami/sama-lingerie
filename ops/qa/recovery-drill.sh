#!/usr/bin/env bash
# Disposable CI Postgres and local mock storage only. No production credentials.
set -euo pipefail
umask 077
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
export PGPASSWORD='sama-ci-only'
export SAMA_DATABASE_URL='postgresql://sama:sama-ci-only@127.0.0.1:5432/sama_fixture'
destination='postgresql://sama:sama-ci-only@127.0.0.1:5432/sama_recovered'
# The CI service container is the only allowed endpoint.
psql "$SAMA_DATABASE_URL" -v ON_ERROR_STOP=1 <<'SQL'
CREATE TABLE public.qa_inventory (id text PRIMARY KEY, quantity integer NOT NULL);
CREATE TABLE public.qa_orders (id text PRIMARY KEY, total integer NOT NULL);
INSERT INTO public.qa_inventory VALUES ('fixture-product', 7);
INSERT INTO public.qa_orders VALUES ('fixture-order', 2000);
SQL
mkdir -p "$work/source/images" "$work/source/sama-backups"
printf 'first image fixture\n' > "$work/source/images/fixture.webp"
printf 'backup fixture\n' > "$work/source/sama-backups/fixture.json"
export RCLONE_CONFIG="$work/rclone.conf"
printf '[fixture]\ntype=alias\nremote=%s/source\n' "$work" > "$RCLONE_CONFIG"
export SAMA_STORAGE_REMOTE='fixture:'
export RESTIC_REPOSITORY="$work/repository"
export RESTIC_PASSWORD='temporary-local-ci-fixture'
export SAMA_SOURCE_REVISION='synthetic-ci-fixture'
restic init
bash ops/backup/backup.sh
# The second backup exercises the incremental media-cache restore path.
psql "$SAMA_DATABASE_URL" -v ON_ERROR_STOP=1 -c "UPDATE public.qa_inventory SET quantity=5 WHERE id='fixture-product';"
printf 'second image fixture with more bytes\n' > "$work/source/images/fixture.webp"
bash ops/backup/backup.sh
restic restore latest --host sama-production --tag sama-store --target "$work/restored" --verify
manifest=$(find "$work/restored" -type f -name manifest.json -print -quit)
test -n "$manifest"
restored=${manifest%/manifest.json}
python3 ops/backup/verify.py "$restored"
cmp "$work/source/images/fixture.webp" "$restored/images/fixture.webp"
cmp "$work/source/sama-backups/fixture.json" "$restored/sama-backups/fixture.json"
psql "$SAMA_DATABASE_URL" -v ON_ERROR_STOP=1 -c 'CREATE DATABASE sama_recovered;'
psql "$destination" -v ON_ERROR_STOP=1 <<'SQL'
CREATE TABLE public.qa_inventory (id text PRIMARY KEY, quantity integer NOT NULL);
CREATE TABLE public.qa_orders (id text PRIMARY KEY, total integer NOT NULL);
SQL
pg_restore --data-only --no-owner --no-privileges --exit-on-error --single-transaction --dbname "$destination" "$restored/store.dump"
test "$(psql "$destination" -Atc "SELECT quantity FROM public.qa_inventory WHERE id='fixture-product'")" = 5
test "$(psql "$destination" -Atc "SELECT total FROM public.qa_orders WHERE id='fixture-order'")" = 2000
# A deliberately corrupted, disposable restored photo must be rejected.
printf 'unexpected corruption\n' >> "$restored/images/fixture.webp"
if python3 ops/backup/verify.py "$restored"; then
  echo 'ERROR: corrupted test backup was accepted' >&2; exit 1
fi
echo 'Two encrypted backups, isolated database recovery, photo recovery and corruption detection passed.'
