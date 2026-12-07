# Docker production deployment

[English](deployment.md) | [简体中文](deployment.zh-CN.md)

The repository provides an API, a separate Worker, Next.js, PostgreSQL, Redis, Nginx, daily backups, and optional certificate renewal. Only HTTP/HTTPS are exposed; the database, Redis, and API do not publish host ports. Validate the deployment in Mock mode before configuring live accounts and checking their rates.

## Configuration

Copy `.env.production.example` to `.env.production` in the repository root and configure:

- `PUBLIC_HOST`: a hostname only, such as `xpulse.example.com`; `PUBLIC_ORIGIN`: the full HTTPS origin.
- `ALLOWED_WEB_ORIGINS`: the same public origin; keep `COOKIE_SECURE=true`.
- `ADMIN_USERNAME`, `ADMIN_PASSWORD_HASH`: run `pnpm auth:hash` to generate a bcrypt hash from hidden password input. The password is limited to 72 UTF-8 bytes.
- `SESSION_SECRET`, `ADMIN_TOKEN`: generate a separate random value of at least 32 characters for each; `MASTER_KEY` is 32 random bytes encoded as 64 hexadecimal characters.
- `POSTGRES_PASSWORD`: a random URL-safe password containing only letters, digits, underscores, and hyphens.
- `TLS_DIRECTORY`: an absolute host path containing `fullchain.pem` and `privkey.pem`.

In the Compose env file, put the bcrypt hash in single quotes to preserve its `$` characters, for example `ADMIN_PASSWORD_HASH='$2b$10$…'`. Do not commit configuration or keys. Back up the master key separately and securely; saved credentials cannot be decrypted if it is lost.

Use `openssl rand -hex 32` to generate a master key, session secret, or administrator token. Generate a different value for each purpose.

## Obtain the initial HTTPS certificate

If another system already manages your certificate, put the full certificate chain and private key in `TLS_DIRECTORY` and let that system handle renewal. After updating the files, run `docker compose --env-file .env.production -f compose.production.yaml exec nginx nginx -s reload`.

If you use the included Let's Encrypt renewal service, the initial certificate must also be written into its `letsencrypt` named volume. Point the domain's DNS at the host, open ports 80/443, and create `TLS_DIRECTORY`. Before Nginx occupies port 80, run the commands below with your domain and email address. Issuance submits the domain and email address to Let's Encrypt and accepts its terms of service.

```sh
docker compose --env-file .env.production -f compose.production.yaml run --rm --no-deps -p 80:80 --entrypoint certbot certbot certonly --standalone --cert-name xpulse.example.com -d xpulse.example.com --email you@example.com --agree-tos --no-eff-email
docker compose --env-file .env.production -f compose.production.yaml run --rm --no-deps --entrypoint /bin/sh certbot /opt/x-pulse/sync-certificate.sh
```

`--cert-name` must match `PUBLIC_HOST`. Supplying two PEM files alone does not create Certbot's renewal records. To reuse existing Let's Encrypt storage, import its complete contents into the `letsencrypt` volume, including `live`, `archive`, and `renewal`.

## Build and start

```sh
docker compose --env-file .env.production -f compose.production.yaml up -d --build --wait
docker compose --env-file .env.production -f compose.production.yaml ps
```

The migration container applies the repository's versioned database migrations before the API starts. The Worker uses the same database, Redis, uploads volume, and configuration. It must remain running to execute scheduled posts, recover queues, monitor keywords, and run automated posting.

Enable certificate renewal managed by this configuration:

```sh
docker compose --env-file .env.production -f compose.production.yaml --profile tls-renew up -d
docker compose --env-file .env.production -f compose.production.yaml run --rm --no-deps --entrypoint certbot certbot renew --dry-run --webroot -w /var/www/certbot
```

The renewal service checks every 12 hours; Nginx validates and reloads certificates hourly. HTTP redirects to HTTPS. Container JSON logs are limited to 10 MB per file, with five files retained.

After upgrading the code, run `up -d --build --wait` again. Nginx uses Docker DNS and resolves the Web container again when its address changes. Single-host named volumes retain the database, queues, and images; `down` does not delete that data. Do not use `down -v` on a production project.

## Enable live calls

Keep persistent storage and HTTPS authentication configured, then set `MOCK_MODE=false`. Explicitly configure the per-call cost estimates for reads, trends, text posts, posts containing URLs, image uploads, and ALT metadata. Image upload and ALT rates may explicitly be `0` if that matches your verified account rates. Connection tests also require the corresponding `READ_CONNECTION_COST_MICROS` and `X_CONNECTION_COST_MICROS`.

Credentials can come from environment variables or be saved through the settings page with AES-256-GCM encryption. Live mode lets you start the workspace before entering credentials; operations with missing credentials are rejected before a paid call. Clearing credentials records a disabled state, so old environment credentials do not automatically return. Each publish operation keeps the credential snapshot taken when it started; updates apply to later operations.

Mock and live caches, drafts, bookmarks, keywords, schedules, and publish tasks are isolated. The budget ledger enforces a shared total limit; switching modes does not bypass existing reservations. Costs are conservative estimates calculated from configuration rather than supplier invoices; unknown responses retain exposure for attempted steps. Start with a small read and text post, check the supplier console, and then enable ongoing monitoring.

## Backup and restore

The backup container creates a compressed `pg_dump` daily at 02:00 UTC, validates the gzip archive, and retains backups for 14 days. To back up manually:

```sh
docker compose --env-file .env.production -f compose.production.yaml exec backup /bin/sh /opt/x-pulse/backup.sh
docker compose --env-file .env.production -f compose.production.yaml exec backup ls -lh /backups
```

Database backups are stored in the `backups` named volume. Copy them regularly to a separate host, and back up the `uploads` volume, TLS files, and master key separately. A database backup alone cannot restore image files. Redis AOF persists the queue; unfinished schedules in the database can be enqueued again if the queue is lost.

Stop the API and Worker before restoring a backup into a newly created empty database. Example for a Linux host; replace the backup path:

```sh
gzip -t xpulse-YYYYMMDDTHHMMSSZ.sql.gz
gzip -dc xpulse-YYYYMMDDTHHMMSSZ.sql.gz | docker compose --env-file .env.production -f compose.production.yaml exec -T postgres sh -c 'exec psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
```

Do not import directly into a database that already contains business data. After restoring, use the same `MASTER_KEY` to verify credentials, images, and schedules before resuming services. Publish operations with unknown outcomes are not automatically resent; check the X account's records first.

## Troubleshooting

Run `docker compose --env-file .env.production -f compose.production.yaml logs --tail=100 api worker web nginx backup` to inspect recent logs. For login problems, check the public origin, HTTPS, and Secure cookies first. If the Worker is not executing, check its process, Redis, and schedule states. Production configuration does not return raw upstream errors or keys.

See [Testing and verification](testing.md) for the commands and conditions for isolated production-stack acceptance tests. After deployment, verify your own domain, certificate, network, account permissions, and actual supplier charges.
