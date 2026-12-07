# Alibaba Cloud deployment with shared Caddy

[English](aliyun-deployment.md) | [简体中文](aliyun-deployment.zh-CN.md)

This guide uses `https://xpulse.example.com/x-pulse/` to show how to add X-Pulse to an Ubuntu host that already runs Caddy and PostgreSQL. Domains, ports, and directories are examples; allocate them for your own environment. See the [native deployment template](../deploy/native/README.md) for complete systemd, backup, and permission settings, or the [Docker deployment guide](deployment.md) for a separate Docker stack.

## Resource allocation

| Component | Example allocation |
| --- | --- |
| HTTPS | Shared Caddy, preserving the `/x-pulse` prefix |
| Web / API | `127.0.0.1:3210` / `127.0.0.1:4210` |
| Redis | Separate Redis 7 instance at `127.0.0.1:6381`, with password authentication and AOF |
| PostgreSQL | Separate `xpulse` database and a non-superuser role |
| Application | `/opt/xpulse/releases/<Git-commit>`; `/opt/xpulse/current` points to the active release |
| Configuration / data | `/etc/xpulse` / `/var/lib/xpulse` |
| Services | `xpulse-api`, `xpulse-worker`, `xpulse-web`, `xpulse-redis` |
| Backups | `xpulse-backup.timer`; the template runs daily at 03:20 in the server's local time, with up to ten minutes of random delay, retaining fourteen days |

Before the first deployment, check existing port use, database connection capacity, and available memory. Create a dedicated system user and directories, then configure login credentials, sessions, the master key, and the HTTPS origin using the templates. Check the workflows in persistent Mock mode before connecting live services.

Import [xpulse.caddy](../deploy/native/xpulse.caddy) into the existing Caddy site block. Proxy only the Web service and preserve the complete path prefix. The API, PostgreSQL, and Redis listen only on private addresses. Save and validate the configuration before adding the route and reloading Caddy.

## Release procedure

1. Complete the [test procedure](testing.md) for the same commit. Root-path and `/x-pulse` browser tests require separate builds and must not write to the same `.next` directory simultaneously.
2. Keep the working tree clean and run `node scripts/package-native.mjs <local-output-directory>`. The script builds a Linux release through Docker, uses `/x-pulse` by default, and outputs an archive, SHA-256 checksum, and complete commit identity.
3. Upload through your protected SSH channel to `/opt/xpulse/incoming`, verify SHA-256, and extract into a new commit directory. Keep configuration, the master key, and media outside the program directory.
4. Pause the backup timer, confirm the backup task has finished, and stop this application's write services. Take a consistent backup, apply compatible migrations, atomically switch `current`, start and check each service, and resume the timer. The native deployment template gives the detailed sequence.
5. Read `/x-pulse/release.json` from the public endpoint and verify the full commit ID and `sourceDirty=false`. Check login, all six business pages, deep-link refreshes, image previews, drafts, schedules, and logout. Also check the entry points of other applications already on the host.

`/health` indicates only that the API process is alive. Acceptance also requires real application requests, Worker status, logs, and database/Redis connectivity checks. Pushing to GitHub and releasing to a server are separate steps.

## Live services and networking

The server initiates live authorization, publishing, AI generation, and search requests. The deployment host must reach the configured providers; an administrator's browser reaching X does not establish that the server can reach it. See [OAuth 2.0 configuration](x-oauth2.md) and [automated posting](automation.md).

Store account credentials in protected environment files or the application's encrypted settings. Do not commit runtime configuration, initial passwords, backups, business data, or deployment logs. Back up the master key separately; existing credentials cannot be decrypted if it is lost.

## Rollback

Before upgrading, record `readlink -f /opt/xpulse/current`. Once you have confirmed that the old version is compatible with the current database, switch this application's `current` back to that release and restart the API, Worker, and Web services. Preserve images, configuration, and business data added after deployment; rolling back code does not replace the database.

If initial integration fails, remove this application's Caddy import, restore the previous configuration, validate it, and reload. Rehearse database restoration in a separate empty database before deciding on the production cutover.
