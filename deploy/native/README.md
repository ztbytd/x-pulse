# Ubuntu 24 native deployment template

[English](README.md) | [简体中文](README.zh-CN.md)

This directory targets Ubuntu x86_64 hosts that already run Caddy and PostgreSQL 16. Web, API, Worker, and the dedicated Redis instance all run as the `xpulse` user. Caddy proxies only `127.0.0.1:3210`; Next's same-origin proxy connects to `127.0.0.1:4210`, and API/Worker use Redis at `127.0.0.1:6381`. No additional Docker, Nginx, or certificate service is required on the deployment host.

## Directories and builds

```text
/opt/xpulse/runtime/node/                 Private Node 24; bin/node is the fixed entry point
/opt/xpulse/runtime/redis/bin/            Private redis-server and redis-cli binaries
/opt/xpulse/releases/<sha>/               Linux build, workspace dependencies, migrations
/opt/xpulse/current -> releases/<sha>     Active release
/etc/xpulse/xpulse.env                    API, Worker, and backup environment variables
/etc/xpulse/web.env                       Web environment variables; no secrets
/etc/xpulse/redis.conf                    Dedicated Redis configuration, including its password
/var/lib/xpulse/uploads/                  Media and metadata shared by API/Worker
/var/lib/xpulse/next-cache/               Next runtime cache
/var/lib/xpulse/redis/                    Redis AOF/RDB
/var/backups/xpulse/                      Database and media backups
```

An administrator creates the `xpulse` system user without interactive login. Code and private Node/Redis binaries are owned by root and readable/executable by xpulse. Create data and backup directories with ownership `xpulse:xpulse` and mode `0700`; use `root:xpulse` and `0750` for the configuration directory, and `root:xpulse` with `0640` for the three configuration files. Confirm that the PostgreSQL 16 client, Bash, tar, gzip, and util-linux are installed. There is no need to install or stop the system Redis service or install global Node. Check the private Redis binaries' version, source, and compatibility with the host's shared libraries.

Build on Linux. Install dependencies from the lockfile, then run `pnpm db:generate` and `pnpm build`. For a subpath deployment, set `NEXT_PUBLIC_BASE_PATH=/x-pulse` at build time. Explicitly load the production `DATABASE_URL` before running `pnpm db:migrate`. Prisma CLI is a development dependency; do not remove it before generation and migration. Next does not currently use standalone output, so release archives must retain workspace dependencies and `apps/web/.next`. Do not upload Windows `node_modules`, the root `.env`, or `apps/web/.env*`.

Before activating each release, move or clear `apps/web/.next/cache`, then replace it with a symlink to `/var/lib/xpulse/next-cache`. Services may write only to the persistent directories above, not to release code.

From a clean, committed, tested working tree, run `node scripts/package-native.mjs <package-output-directory>`. This command builds a Linux archive in local Docker, records the full Git commit, build time, and path prefix, and outputs an archive and `.sha256` checksum file. The default prefix is `/x-pulse`. After uploading, verify SHA-256 before extracting into the matching commit directory. This flow does not depend on GitHub Actions.

## Environment variables

`web.env` contains only:

```ini
API_BASE_URL=http://127.0.0.1:4210
NEXT_PUBLIC_BASE_PATH=/x-pulse
```

Configure at least the following in `xpulse.env`, replacing every placeholder. An EnvironmentFile is not a shell script: do not use `export`, variable expansion, or command substitution. URL-encode passwords in URIs. Keep bcrypt's `$` characters literal in this file.

```ini
HOST=127.0.0.1
PORT=4210
STORAGE_MODE=persistent
MOCK_MODE=true
DATABASE_URL=postgresql://xpulse:<URL-encoded-password>@127.0.0.1:5432/xpulse?schema=public
DATABASE_POOL_MAX=4
REDIS_URL=redis://:<URL-encoded-password>@127.0.0.1:6381/0
UPLOAD_DIR=/var/lib/xpulse/uploads
ADMIN_USERNAME=<administrator-name>
ADMIN_PASSWORD_HASH=<bcrypt-hash>
ADMIN_TOKEN=<random-value-at-least-32-characters>
SESSION_SECRET=<random-value-at-least-32-characters>
MASTER_KEY=<fixed-64-character-hexadecimal-key>
COOKIE_SECURE=true
COOKIE_PATH=/x-pulse
ALLOWED_WEB_ORIGINS=https://<actual-domain>
X_OAUTH2_REDIRECT_URI=https://<actual-domain>/x-pulse/oauth/x/callback
MONTHLY_BUDGET_USD=10
CACHE_TTL_SECONDS=900
BACKUP_DIR=/var/backups/xpulse
BACKUP_RETENTION_DAYS=14
```

Configure production login credentials even if you start in Mock mode, so a public domain does not enable the local demo account. With `MOCK_MODE=false`, also provide verified `READ_PAGE_COST_MICROS`, `TRENDS_REQUEST_COST_MICROS`, `X_TEXT_COST_MICROS`, `X_URL_COST_MICROS`, `X_MEDIA_UPLOAD_COST_MICROS`, and `X_MEDIA_METADATA_COST_MICROS`. Upstream credentials can be saved with encryption through application settings. API/Worker must use the same MASTER_KEY, PostgreSQL, Redis, and UPLOAD_DIR. Existing database preferences take precedence over the budget and cache environment defaults.

Reuse the existing PostgreSQL instance and create only a separate `xpulse` database and non-superuser `xpulse` role. Limit migration privileges to this database. With `DATABASE_POOL_MAX=4`, API and Worker each use at most 4 pool connections, or 8 total; leave additional capacity for migrations, backups, and other applications. Without configuration, each pool defaults to 10 connections.

The administrator creates `redis.conf`; do not commit its password. Configure at least:

```conf
bind 127.0.0.1
protected-mode yes
port 6381
requirepass <random-password>
dir /var/lib/xpulse/redis
pidfile /run/xpulse-redis/redis.pid
appendonly yes
appendfsync everysec
maxmemory 64mb
maxmemory-policy noeviction
daemonize no
supervised no
logfile ""
```

`maxmemory` limits Redis data memory rather than the process's RSS; AOF rewriting also needs additional memory. The services use fixed cache and BullMQ prefixes, so this instance must not share a logical database with another X-Pulse deployment. Allow loopback access only, and keep existing applications' Redis configurations separate.

The Redis service uses private binaries and `Type=simple`, so the binaries do not need libsystemd notification support. On shutdown, systemd sends SIGTERM and waits for Redis to persist and exit. It does not shut down Redis through a redis-cli command line containing the password. There is no need to run apt/dpkg or operate the default OS Redis service.

API/Worker use `Wants` and `After` to start Redis, without binding their lifetime to its process. Brief Redis restarts recover through client reconnection or application restart on failure; dependency shutdown does not leave the application permanently stopped.

## systemd and Caddy

As root, install this directory's `*.service` and `*.timer` files into `/etc/systemd/system/` with mode `0644`. Install or keep `backup.sh` executable with mode `0750`. On Linux, first run:

```sh
bash -n /opt/xpulse/current/deploy/native/backup.sh
systemd-analyze verify /etc/systemd/system/xpulse-{api,web,worker,redis,backup}.service /etc/systemd/system/xpulse-backup.timer
systemctl daemon-reload
systemctl enable --now xpulse-redis.service xpulse-api.service xpulse-worker.service xpulse-web.service
systemctl enable --now xpulse-backup.timer
```

Web has `MemoryMax=192M`; API/Worker each have `128M`. Node old-space limits are 96/64/64 MiB respectively, leaving room for memory outside the heap and native dependencies. Reaching a hard limit terminates and restarts the process; check peak RSS, OOM events, and latency after deployment. The V8-incompatible `MemoryDenyWriteExecute` option is not enabled. Web loads only `web.env` and hides sensitive configuration and business data in its mount namespace.

Import this directory's `xpulse.caddy` inside the existing HTTPS site block. It matches `/x-pulse` and `/x-pulse/*` and forwards the full prefix and Host to `127.0.0.1:3210`, using the existing HTTPS and certificate management. Do not use `handle_path`, which strips the prefix, or expose API, Redis, or PostgreSQL ports publicly. Inspect logs with `journalctl -u xpulse-api -u xpulse-worker -u xpulse-web`. API `/health` is a liveness probe; verify actual login, reads, and schedules as well. The public release manifest is `/x-pulse/release.json`.

For upgrades, first pause the backup timer and confirm the backup service has finished, then stop API, Worker, and Web. Deploy the new release, apply migrations, atomically switch `current`, restart the applications, and resume the timer. Do not also run `pnpm start`, which would start additional API/Web/Worker processes. At startup and every 15 seconds, the Worker recovers tasks awaiting queue insertion from PostgreSQL. Publish tasks with uncertain outcomes are not automatically resent.

## Consistent backup and restore

The timer triggers daily at 03:20 in the server's local time, with up to 10 minutes of random delay. `Persistent=true` catches up after a missed run. Backups create a brief API maintenance window: systemd's `Conflicts` and ordering dependencies gracefully stop API/Worker first, then `OnSuccess`/`OnFailure` restart both after backup completion or failure. Web keeps running, so requests may report that the API is unavailable during this window. This behavior also starts those two services if they were already stopped; disable the timer during planned downtime. Do not deploy a release or manually start write processes during backup.

Running as xpulse, the script checks again that both write services are stopped, creates a full-database `pg_dump` and a tar archive of all uploads, verifies the archives and checksums, then atomically renames the completed directory. Database and media remain consistent when all writes originate from these two services and there are no external writes during backup. An online PostgreSQL dump alone cannot provide an atomic snapshot across the filesystem. A file lock prevents overlapping backups. Failures remove incomplete directories, and complete backups are retained for 14 days. The backup service has write access only to `/var/backups/xpulse` and does not modify media or the database. The `schema` parameter in `DATABASE_URL` is not passed to libpq, and the password is not placed in pg_dump command-line arguments.

For a manual consistent backup, run `systemctl start xpulse-backup.service` and check the exit status plus `COMPLETE` and `SHA256SUMS` in the backup directory. The template does not back up MASTER_KEY, login secrets, or env files. Save a protected copy of `/etc/xpulse` separately in your existing secret-backup system; upstream credentials in PostgreSQL cannot be decrypted without the original MASTER_KEY. Copy complete backups to a separate host or storage location rather than keeping only a same-host copy.

Before restoring, stop API/Worker and pause the timer. Verify with `sha256sum -c SHA256SUMS`, restore `database.dump` into a dedicated empty database, extract `uploads.tar.gz` into an empty uploads directory, and check xpulse ownership. Retain the original MASTER_KEY, use the version matching the backup, then start API/Worker/Web. Redis queues can be rebuilt from PostgreSQL, but do not run `FLUSHALL` on an instance shared by running services. Rehearse restoration in a separate empty database and directory before replacing production data.
