#!/bin/bash
set -Eeuo pipefail
umask 077

fail() { printf '%s\n' "$1" >&2; exit 1; }

backup_dir=${BACKUP_DIR:-/var/backups/xpulse}
upload_dir=${UPLOAD_DIR:-/var/lib/xpulse/uploads}
retention=${BACKUP_RETENTION_DAYS:-14}
node_bin=${BACKUP_NODE_BIN:-/opt/xpulse/runtime/node/bin/node}

[[ "$retention" =~ ^[0-9]{1,3}$ ]] || fail 'BACKUP_RETENTION_DAYS must be an integer from 1 to 365.'
(( 10#$retention >= 1 && 10#$retention <= 365 )) || fail 'BACKUP_RETENTION_DAYS must be between 1 and 365.'
retention=$((10#$retention))
[[ "$backup_dir" = /* && "$backup_dir" != / ]] || fail 'BACKUP_DIR must be an absolute directory other than /.'
[[ "$upload_dir" = /* && "$upload_dir" != / ]] || fail 'UPLOAD_DIR must be an absolute directory other than /.'
[[ -x "$node_bin" ]] || fail 'The private Node runtime is unavailable.'
for command in /usr/bin/pg_dump /usr/bin/pg_restore /usr/bin/tar /usr/bin/gzip /usr/bin/flock /usr/bin/sha256sum /usr/bin/systemctl; do
  [[ -x "$command" ]] || fail "Required executable unavailable: $command"
done

mkdir -p -- "$backup_dir"
backup_dir=$(realpath -e -- "$backup_dir")
upload_dir=$(realpath -e -- "$upload_dir")
[[ "$backup_dir" != / && "$upload_dir" != / ]] || fail 'Backup and upload directories must not resolve to /.'
[[ -d "$upload_dir" ]] || fail 'UPLOAD_DIR is unavailable.'
case "$backup_dir/" in "$upload_dir/"*) fail 'BACKUP_DIR must not be inside UPLOAD_DIR.';; esac
case "$upload_dir/" in "$backup_dir/"*) fail 'UPLOAD_DIR must not be inside BACKUP_DIR.';; esac

exec 9>"$backup_dir/.backup.lock"
/usr/bin/flock -n 9 || fail 'Another X-Pulse backup is running.'

# systemd stops both writers before this oneshot starts. Refuse an online
# invocation: PostgreSQL alone cannot snapshot the media filesystem.
for unit in xpulse-api.service xpulse-worker.service; do
  [[ $(/usr/bin/systemctl show --property=LoadState --value "$unit") == loaded ]] || fail "Service not installed: $unit"
  state=$(/usr/bin/systemctl show --property=ActiveState --value "$unit")
  case "$state" in inactive|failed) ;; *) fail "Stop $unit before taking a consistent backup.";; esac
done

started=$(date -u +%Y-%m-%dT%H:%M:%SZ)
stamp=$(date -u +%Y%m%dT%H%M%SZ)
staging=$(mktemp -d "$backup_dir/.xpulse-$stamp-XXXXXXXX")
final="$backup_dir/xpulse-${staging##*/.xpulse-}"
cleanup() {
  local status=$?
  trap - EXIT
  if [[ -n "${staging:-}" && "$staging" == "$backup_dir"/.xpulse-* && -d "$staging" ]]; then
    rm -rf -- "$staging"
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP

# Parse the app URL without passing its password through process arguments.
# Prisma's schema= parameter is not a libpq connection parameter; use the
# complete database, including migration history, instead of a schema-only dump.
"$node_bin" --input-type=module >"$staging/database.dump" <<'NODE'
import { spawnSync } from 'node:child_process';
const env = { ...process.env, PGAPPNAME: 'xpulse-backup', PGCONNECT_TIMEOUT: process.env.PGCONNECT_TIMEOUT ?? '10' };
const raw = process.env.BACKUP_DATABASE_URL ?? process.env.DATABASE_URL;
if (raw) {
  try {
    const url = new URL(raw);
    if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error();
    if (!url.hostname || !url.username || !url.pathname.slice(1)) throw new Error();
    env.PGHOST = url.hostname.replace(/^\[|\]$/g, '');
    env.PGPORT = url.port || '5432';
    env.PGDATABASE = decodeURIComponent(url.pathname.slice(1));
    env.PGUSER = decodeURIComponent(url.username);
    env.PGPASSWORD = decodeURIComponent(url.password);
    for (const [query, key] of [['sslmode', 'PGSSLMODE'], ['sslrootcert', 'PGSSLROOTCERT'], ['sslcert', 'PGSSLCERT'], ['sslkey', 'PGSSLKEY']]) {
      if (url.searchParams.has(query)) env[key] = url.searchParams.get(query);
    }
  } catch {
    process.stderr.write('Invalid backup database connection configuration.\n');
    process.exit(1);
  }
}
if (!env.PGHOST || !env.PGDATABASE || !env.PGUSER) {
  process.stderr.write('Set DATABASE_URL or explicit PGHOST, PGDATABASE and PGUSER.\n');
  process.exit(1);
}
const result = spawnSync('/usr/bin/pg_dump', ['--format=custom', '--no-owner', '--no-acl', '--lock-wait-timeout=30000'], {
  env, stdio: ['ignore', 1, 2],
});
if (result.error) process.stderr.write('Could not execute pg_dump.\n');
process.exit(result.status ?? 1);
NODE

/usr/bin/pg_restore --list "$staging/database.dump" >/dev/null
/usr/bin/tar --create --gzip --file="$staging/uploads.tar.gz" --directory="$upload_dir" .
/usr/bin/gzip --test "$staging/uploads.tar.gz"
printf 'started_utc=%s\ncompleted_utc=%s\nconsistency=api-and-worker-stopped\nrelease=%s\n' \
  "$started" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$(readlink -f /opt/xpulse/current)" >"$staging/manifest.txt"
(
  cd -- "$staging"
  /usr/bin/sha256sum database.dump uploads.tar.gz manifest.txt >SHA256SUMS
)
touch "$staging/COMPLETE"
mv -- "$staging" "$final"
staging=

# Only prune complete, top-level directories created by this script. Never
# follow symlinks or remove unrelated files in a shared backup destination.
while IFS= read -r -d '' expired; do
  name=${expired##*/}
  [[ "$name" =~ ^xpulse-[0-9]{8}T[0-9]{6}Z-[[:alnum:]]{8}$ ]] || continue
  [[ -f "$expired/COMPLETE" && ! -L "$expired" ]] || continue
  [[ $(realpath -e -- "$expired") == "$backup_dir/$name" ]] || fail 'Unexpected retention path.'
  find "$expired" -depth -delete
done < <(find "$backup_dir" -mindepth 1 -maxdepth 1 -type d -name 'xpulse-*' -mtime "+$((retention - 1))" -print0)

printf 'X-Pulse database and media backup completed: %s\n' "$final"
