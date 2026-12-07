# X-Pulse

**A self-hosted workspace for discovering X posts, researching ideas, and publishing content.**

Search and save posts, write with a live preview, schedule image posts, and generate drafts from web research or X sources. A shared budget ledger records estimated upstream costs before requests run.

[简体中文](docs/README.zh-CN.md) · [Deployment](docs/deployment.md) · [Automation](docs/automation.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## Features

| Workspace | What it does |
| --- | --- |
| **Hot posts** `/hot` | Filter candidates by language, time and engagement; sort, bookmark, copy, and start a draft from a source. |
| **Keyword radar** `/search` | Search with keywords or advanced syntax, and maintain watched topics with scheduled refreshes. |
| **Compose** `/compose` | Weighted character count, live preview, drafts, up to four images with ALT text, immediate publishing, and scheduled publishing. |
| **Automation** `/automation` | Research from web search or X posts, generate and review drafts, then approve them into the publishing queue. Supports fixed times, intervals, random windows, and content filters. |
| **Usage and budget** `/billing` | A UTC monthly budget, request reservations, settlement, unresolved costs, cache metrics, and an audit ledger. |
| **Settings** `/settings` | Encrypted credentials, X OAuth 2.0, an OpenAI-compatible model endpoint, research providers, and cache preferences. |

The interface supports **English, 简体中文, 日本語, 한국어, and Español**. UI language and generated content language are separate settings.

X-Pulse currently serves **one administrator and one active X account per installation**.

## Quick start

Requirements: **Node.js 24 LTS** recommended (minimum **22.13**), **pnpm 11.25.0**. Docker is needed only for the bundled PostgreSQL/Redis setup.

```sh
git clone https://github.com/ztbytd/x-pulse.git
cd x-pulse
pnpm install --frozen-lockfile
pnpm db:generate
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000). The default local fixture environment uses **`admin` / `xpulse-demo`**, runs no upstream requests, and starts the Web app on port `3000` and API on `4000`.

To change configuration, copy [`.env.example`](.env.example) to `.env` in the repository root. The workspace launcher loads this file; existing process environment variables take precedence. Set `WEB_PORT` and `PORT` to change ports.

The default `STORAGE_MODE=memory` keeps application records in the API process. Records and saved credentials are cleared on restart. Uploaded files are stored separately in `UPLOAD_DIR` (default `uploads/`).

## Persistent local setup

Copy `.env.example` to `.env`, set `STORAGE_MODE=persistent`, then run:

```sh
pnpm infra:up
pnpm db:migrate
pnpm dev
```

The bundled PostgreSQL and Redis services bind to loopback ports `15432` and `16379`. The launcher starts a separate Worker alongside Web and API. The Worker executes scheduled posts, topic refreshes, and queue recovery.

API and Worker must share the database, Redis, `UPLOAD_DIR`, `MASTER_KEY`, and runtime mode. `pnpm infra:down` stops the local infrastructure and retains its data volumes.

## Connect live services

Live operation requires persistent storage, explicit administrator credentials, configured request prices, and access from the server to the upstream services.

1. Generate a password hash with `pnpm auth:hash`, then configure `ADMIN_USERNAME`, `ADMIN_PASSWORD_HASH`, `SESSION_SECRET`, and `ADMIN_TOKEN`.
2. Set a random **64-character hexadecimal `MASTER_KEY`** to encrypt saved credentials. Back up this key separately from the database.
3. Use HTTPS, `COOKIE_SECURE=true`, and explicit `ALLOWED_WEB_ORIGINS` for a public deployment. A loopback-only HTTP setup can explicitly enable `LOCAL_LIVE_HTTP=true`; see [deployment configuration](docs/deployment.md).
4. Configure all required request-cost estimates in `.env`, then set `MOCK_MODE=false` and `STORAGE_MODE=persistent`.
5. In Settings, save the **TwitterAPI.io** read key and connect an X account using **OAuth 2.0**. See [X OAuth setup](docs/x-oauth2.md). Legacy OAuth 1.0a credentials remain supported.
6. For AI drafts, configure an **OpenAI-compatible** endpoint, key, and model. Web research supports **DeepSeek Search, Tavily, Exa, or Brave**. Research from X posts uses the read key instead of a web-search provider.

Only the services used by a workflow need their credentials. Missing credentials block the corresponding operation. Connection tests and generation tests can make billable upstream requests; configure their cost estimates before using them.

Saved credentials use AES-256-GCM encryption. The browser receives masked status, not stored secret values. Submitting an empty credential field retains its value; clearing it disables that service, including environment-variable fallback.

## Publishing and automation

- Compose supports **JPG, PNG, and WEBP**, up to four images per post, **5 MiB and 40 megapixels per image**. Uploads are validated and decoded server-side. ALT text and attachment order are preserved.
- New automation plans start paused and default to **review before scheduling**. Generate candidates, inspect their text and sources, edit them, and confirm them into Compose's pending queue. Automatic publishing and draft-only modes are also available.
- Source images and videos can be previewed during research. They are references; they are not automatically attached to your post.
- Confirmed publishing schedules are independent of their source plan. Pause or archive a plan to stop its future automation; cancel already confirmed schedules in Compose.
- Publishing uses persistent idempotency identifiers. An `uncertain` result needs reconciliation; a `partial` result means the main post was sent but its reply needs checking. Neither state automatically resends the main post.

See [automation behavior](docs/automation.md) for timing, filters, review, and retry rules.

## Scope and costs

The hot-post view sorts **one search page of up to 20 candidates locally**. It is not a comprehensive global X ranking. Results depend on the configured provider, query, and filters.

Current publishing supports text and images. Source videos are viewable, but video uploads and AI-generated media are not implemented. AI drafting receives source text and media metadata, not image or video frames. Automated review uses the configured model; source links remain available for human verification.

The ledger uses integer microdollars (**1 USD = 1,000,000 micros**), reserves estimated costs before a call, and retains possible costs when a request's outcome is unknown. Prices are configured locally and must be checked against provider billing. A URL in the main post and a URL moved to a reply are estimated as their respective complete request sequences.

The project does not automate likes, follows, comments, or direct messages. It does not currently provide multi-tenant hosting or a post-performance analytics loop.

## Build and verify

```sh
pnpm build
pnpm start
```

`pnpm start` runs the built Web app and API, plus the Worker in persistent mode.

```sh
pnpm typecheck
pnpm test
pnpm test:integration
pnpm smoke
pnpm test:e2e
```

Integration tests need PostgreSQL and Redis. Browser tests need a production build and a browser: Windows uses installed Chrome when available; other environments can run `pnpm exec playwright install --with-deps chromium`. The test suites use isolated data and upstream fixtures; see [test prerequisites and recorded results](docs/testing.md).

The separate `pnpm test:subpath` suite requires a Web build with `NEXT_PUBLIC_BASE_PATH=/x-pulse`. Set that environment variable before `pnpm build:web` (PowerShell: `$env:NEXT_PUBLIC_BASE_PATH='/x-pulse'`; POSIX shell: `NEXT_PUBLIC_BASE_PATH=/x-pulse pnpm build:web`). Rebuild without the variable before returning to root-path tests.

Production Compose configuration includes Web, API, Worker, PostgreSQL, Redis, HTTPS through Nginx, and backups. See [deployment](docs/deployment.md) and [Caddy/shared-host examples](docs/aliyun-deployment.md). A subpath deployment requires rebuilding with `NEXT_PUBLIC_BASE_PATH` and matching cookie/OAuth paths.

## Documentation

| Guide | English | 简体中文 |
| --- | --- | --- |
| Docker deployment | [Read](docs/deployment.md) | [阅读](docs/deployment.zh-CN.md) |
| Native/systemd deployment | [Read](deploy/native/README.md) | [阅读](deploy/native/README.zh-CN.md) |
| Shared Caddy host | [Read](docs/aliyun-deployment.md) | [阅读](docs/aliyun-deployment.zh-CN.md) |
| Automation | [Read](docs/automation.md) | [阅读](docs/automation.zh-CN.md) |
| X OAuth 2.0 | [Read](docs/x-oauth2.md) | [阅读](docs/x-oauth2.zh-CN.md) |
| Testing | [Read](docs/testing.md) | [阅读](docs/testing.zh-CN.md) |
| Implementation | [Read](docs/implementation.md) | [阅读](docs/implementation.zh-CN.md) |
| Internationalization | [Read](docs/i18n.md) | [阅读](docs/i18n.zh-CN.md) |
| Original design (historical) | [Read](docs/x-pulse-plan.md) | [阅读](docs/x-pulse-plan.zh-CN.md) |

## Project layout

| Path | Responsibility |
| --- | --- |
| `apps/web` | Next.js UI, authentication pages, and the same-origin API proxy |
| `apps/api` | Fastify HTTP API, sessions, settings, media, and Worker entry point |
| `packages/core` | Budget, publishing, discovery, media, and credential services |
| `packages/gateway` | Read-provider, X publishing, AI, and search adapters |
| `packages/database` | Prisma schema and migrations, PostgreSQL repositories, Redis cache |
| `packages/scheduler` | Scheduled publishing, watched topics, and BullMQ/in-memory queues |
| `scripts`, `deploy`, `e2e` | Local tools, deployment configuration, and browser checks |

See [implementation notes](docs/implementation.md), [internationalization](docs/i18n.md), and [the original design](docs/x-pulse-plan.md). The original design records initial requirements; current behavior is documented above and in the implementation.

## License

[MIT](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for dependency and asset information. X and other provider names belong to their respective owners. Upstream APIs and content remain subject to their own terms and permissions.
