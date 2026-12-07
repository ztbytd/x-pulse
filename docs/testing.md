# Testing and Validation

English | [简体中文](testing.zh-CN.md)

Automated tests use synthetic data and injected provider clients; they do not require real X, AI, or search keys. Integration tests use PostgreSQL, Redis, and BullMQ. Browser tests start separate in-memory Mock services. Test instances should be kept separate from day-to-day and production instances.

## Recorded Baseline

The validation recorded for the 2026-12-07 interface localization version passed 322 unit tests, 28 persistent-storage integration tests, and 42 browser cases (39 at the root path and 3 under a subpath). Repository-wide type checking, root-path and `/x-pulse` builds, HTTP smoke tests, and diff checks also passed. These are the results recorded for that version. Results for the current commit are determined by local execution output or the corresponding CI run.

## Reproducing Locally

Requirements: Node.js >= 22.13 (CI uses Node 24), pnpm 11.25, and an environment capable of running Docker Compose. First copy the root `.env.example` to `.env`, retain the Mock configuration, and verify that the database and Redis are separate development instances.

```sh
pnpm install --frozen-lockfile
pnpm db:generate
pnpm infra:up
pnpm db:migrate
pnpm typecheck
pnpm build:web
pnpm test
pnpm test:integration
pnpm smoke
pnpm exec playwright install --with-deps chromium
pnpm test:e2e
```

On Windows, the installed Chrome is used by default. If Chrome is not installed, install Playwright Chromium or specify a browser with `PLAYWRIGHT_EXECUTABLE_PATH`. On Linux, `--with-deps` may require permission to install system dependencies.

Integration tests read `DATABASE_URL` and `REDIS_URL`, with default ports 15432 and 16379. They use a random PostgreSQL schema and Redis namespace, then clean up the data created by the run. The database account needs permission to create and drop test schemas. Do not point these tests at a production database or shared business Redis instance.

Root-path browser tests require free ports 3100 and 4100. Media is written to the ignored `test-results/media` directory. Before building, stop any development or production Web process using the same build directory.

Persistent HTTP smoke testing:

```sh
SMOKE_STORAGE_MODE=persistent pnpm smoke
```

In PowerShell, set `$env:SMOKE_STORAGE_MODE='persistent'`, run `pnpm smoke`, then clear the environment variable when finished.

Subpath browser validation requires a separate build and uses ports 3111 and 4111:

```sh
NEXT_PUBLIC_BASE_PATH=/x-pulse pnpm build:web
pnpm test:subpath
```

In PowerShell, set `$env:NEXT_PUBLIC_BASE_PATH='/x-pulse'` before building and running the tests. Clear the variable when finished, and rebuild before returning to root-path use. The two test suites must not write to the same `apps/web/.next` directory concurrently.

## Main Coverage

- Reads and caching: filtering, sorting, deduplication, advanced queries, request coalescing, failure cooldown, forced-refresh rate limiting, stale snapshots, and fallback when the budget is insufficient.
- Budget: integer microdollars, atomic reservations, month boundaries, uncertain costs, release of unattempted steps, shared budget updates, and cost auditing.
- Publishing and media: weighted characters, link strategies, idempotency conflicts, lost responses, partial success, no resending after unknown outcomes, image decoding, ordering, ALT versions, and reference protection.
- Persistence and scheduling: queue-failure recovery, task claiming, cancellation, credential/budget blocking, bounded safe retries, and restart recovery.
- Automated posting: fixed/interval/random times, timezones and daylight saving time, source research, generation and review, banned-word rewrites, duplicate checks, preview approval, and publishing when due.
- Authentication and credentials: cookies, session revocation, login limits, proxy allowlists, cross-site request validation, AES-GCM, masked responses, clearing and disabling, and OAuth 2.0 PKCE/token rotation.
- Interface localization: five languages, six business pages, mobile layouts, preference persistence, cross-tab synchronization, preservation of post text/forms, and error translations.

Model outputs, search results, and X responses in unit and integration tests use fixtures. Actual provider permissions, prices, networking, and final behavior must be verified in the target deployment; they cannot be inferred from Mock results.

## Isolated Acceptance Testing of Production Orchestration

After creating a disposable Mock instance using [Docker Deployment](deployment.md), run `node scripts/production-smoke.mjs`. This script overwrites and clears the test instance's read credentials and creates drafts, images, and publishing records, so `TEST_ALLOW_DISPOSABLE_DATA=true` must be set explicitly.

Provide `TEST_BASE_URL` and `TEST_LOGIN_FILE` (a protected JSON file containing `username` and `password`). Use `TEST_CA_FILE` for a private test CA and `TEST_HTTP_BASE_URL` to verify HTTP redirects. The login file must not be committed to Git.

`TEST_RESULT_FILE` can save task identity without credentials. After a restart, point `TEST_RECHECK_FILE` to that file and run again to verify persistence and schedule uniqueness. To check Worker recovery, first stop the Worker, then start it after the script reports that the schedule has been saved.

Backup validation should include an actual restore into a separate empty database and empty media directory, while retaining the matching master key. See the [Native Deployment Templates](../deploy/native/README.md) or Docker deployment instructions for the steps.

## Continuous Integration and Dependencies

The [CI workflow](../.github/workflows/ci.yml) includes lockfile installation, dependency auditing, migrations, type checking, builds, unit tests, integration tests, smoke tests, and root-path browser tests. Subpath browser validation follows the separate build process described above.

Run `pnpm audit --audit-level high` to check current dependency advisories. Audit results change as dependencies and advisories are updated. Record the actual commands, commit, and results in issues or PRs; do not submit test credentials, personal account screenshots, or real provider responses.
