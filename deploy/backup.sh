#!/bin/sh
set -eu
set -o pipefail
umask 077
retention=${BACKUP_RETENTION_DAYS:-14}
case "$retention" in ''|*[!0-9]*) echo 'Invalid backup retention' >&2; exit 1;; esac
[ "$retention" -ge 1 ] && [ "$retention" -le 365 ] || exit 1
mkdir -p /backups
target="/backups/xpulse-$(date -u +%Y%m%dT%H%M%SZ)-$$.sql.gz"
temporary="${target}.partial"
trap 'rm -f "$temporary"' EXIT HUP INT TERM
pg_dump --no-owner --no-acl | gzip > "$temporary"
gzip -t "$temporary"
mv "$temporary" "$target"
find /backups -maxdepth 1 -type f -name 'xpulse-*.sql.gz' -mtime "+$((retention - 1))" -delete
echo 'Database backup completed'
