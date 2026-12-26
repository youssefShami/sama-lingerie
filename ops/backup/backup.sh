#!/usr/bin/env bash
# Run only on a trusted computer or private runner, with encrypted local scratch space.
set -euo pipefail
umask 077
: "${SAMA_DATABASE_URL:?Set the source Postgres connection URL (session pooler if needed)}"
: "${SAMA_STORAGE_REMOTE:?Set the read-only rclone source remote, e.g. sama-s3:}"
: "${RESTIC_REPOSITORY:?Set an encrypted restic repository, e.g. rclone:sama-drive:SamaBackups}"
: "${RESTIC_PASSWORD:?Provide the restic password from a private secret store}"
for tool in pg_dump pg_restore rclone restic python3; do command -v "$tool" >/dev/null || { echo "Missing $tool" >&2; exit 1; };done
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
stage="$work/sama-store"
mkdir -p "$stage/images" "$stage/sama-backups"
# Recover the last local media view from encrypted off-site storage. A failed read must not be treated as an empty repository.
restic snapshots --host sama-production --tag sama-store --json > "$work/snapshots.json"
if python3 -c 'import json,sys; sys.exit(not bool(json.load(open(sys.argv[1]))))' "$work/snapshots.json"; then
  restic restore latest --host sama-production --tag sama-store --target "$work/previous" --verify
  previous=$(find "$work/previous" -type f -name manifest.json -print -quit)
  test -n "$previous"
  previous=${previous%/manifest.json}
  cp -a "$previous/images/." "$stage/images/"
  cp -a "$previous/sama-backups/." "$stage/sama-backups/"
fi
# pg_dump takes a consistent snapshot of application tables, including all sales, accounts and stock.
PGDATABASE="$SAMA_DATABASE_URL" pg_dump --format=custom --schema=public --no-owner --no-privileges --file="$stage/store.dump"
pg_restore --list "$stage/store.dump" > "$stage/database-contents.txt"
printf '%s\n' "${SAMA_SOURCE_REVISION:-unknown}" > "$stage/source-revision.txt"
# Only the LOCAL scratch directory is synchronized; never write/delete objects in the source buckets.
for bucket in images sama-backups; do
  rclone sync "${SAMA_STORAGE_REMOTE%:}:$bucket" "$stage/$bucket" --checkers 4 --transfers 4 --retries 3 --stats 0
  rclone check "${SAMA_STORAGE_REMOTE%:}:$bucket" "$stage/$bucket" --one-way --size-only
done
python3 - "$stage" <<'PY'
import datetime, hashlib, json, pathlib, sys
root = pathlib.Path(sys.argv[1]); files = []
for p in sorted(root.rglob('*')):
    if p.is_file():
        with p.open('rb') as f: digest = hashlib.file_digest(f, 'sha256').hexdigest()
        files.append({'path': p.relative_to(root).as_posix(), 'bytes': p.stat().st_size, 'sha256': digest})
(root/'manifest.json').write_text(json.dumps({'format': 1, 'createdAt': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'files': files}, indent=2))
PY
(cd "$stage" && restic backup --host sama-production --tag sama-store .)
restic check
# Retention is intentional and separate: after successful verified backups, run the documented forget command.
echo 'Encrypted off-site backup completed and repository metadata checked.'
