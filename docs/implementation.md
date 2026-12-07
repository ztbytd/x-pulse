# MVP Implementation

English | [简体中文](implementation.zh-CN.md)

The current implementation connects six Next.js business pages to the Fastify API, covering login, trending candidates and watched-topic queries, bookmarks and drafts, text-and-image publishing, scheduling, automated posting, the budget ledger, and credential management. The interface supports Simplified Chinese, English, Japanese, Korean, and Spanish. Synthetic Mock data is used by default; live mode requires persistent storage, your own provider accounts, and network connectivity.

For the research, generation, preview approval, and execution flow for automated posting, see [Automated Posting](automation.md). For X account authorization, see [OAuth 2.0 Configuration](x-oauth2.md). This document describes the underlying data and publishing mechanisms; the current source code is authoritative for endpoints and fields.

## Runtime Topology

| Mode | Data and queues | Scheduling execution | Data after a restart |
| --- | --- | --- | --- |
| Local in-memory | Memory Store and in-process queues | Scheduler in the API process | Business records, schedules, and saved credentials are cleared |
| Persistent | PostgreSQL, Redis, BullMQ | Separate Worker | Database and queue data are retained; pending tasks are recovered after restart |

The development launcher, `pnpm dev`, runs Web and API, and also starts the Worker in persistent mode. `pnpm start` runs the same topology from build artifacts. Start a separate Worker with `pnpm worker`; it requires `STORAGE_MODE=persistent`.

The API and Worker share PostgreSQL, Redis, the media directory, the runtime mode, and the credential master key. The recommended deployment consists of one Web process, one API process, and a separate Worker. Before deploying multiple API replicas, move the in-process forced-refresh rate limiter into shared storage. For production orchestration, HTTPS, and backups, see [Deployment](deployment.md).

## Pages and Access Control

The browser accesses `/api/backend/v1/...` through the allowlisted same-origin Next.js proxy. The proxy forwards session cookies and restricts allowed methods, paths, request body sizes, and request origins. It does not inject a machine Bearer token into the browser.

The administrator password is hashed with bcrypt. Login issues a 12-hour JWT session; the cookie uses HttpOnly and SameSite=Lax. Logout revokes that session. Live mode or listening on a non-local interface requires explicit administrator configuration, a Secure cookie, and an HTTPS origin. Local Mock mode provides `admin / xpulse-demo` when no custom login is configured.

The API also retains `ADMIN_TOKEN` for controlled machine requests. Cookie requests validate trusted origins, and failed login attempts are rate-limited. Credentials, session tokens, and raw upstream errors are not returned as business error details.

## Reads, Caching, and Watched Topics

1. Query keys include the runtime mode and all filters. Keywords are trimmed at both ends while preserving case and advanced search syntax.
2. Posts lists are cached for 15 minutes by default, and trends for 30 minutes. When budget usage reaches 70%, new posts-list cache entries are retained for at least 30 minutes; longer user-configured TTLs remain in effect. The cache is checked again inside the lock to coalesce concurrent requests and forced refreshes.
3. Upstream failures use a 15-second cooldown, preventing the same batch of concurrent requests from making repeated paid upstream calls in sequence.
4. Results are deduplicated, filtered, and sorted locally. The latest post snapshots are saved in PostgreSQL, and trend history is retained in Redis for 30 days.
5. When the upstream service fails or the budget is insufficient, an existing snapshot is returned with an explicit stale status, update time, and reason. An error is returned when no historical data is available.

Trending-search statistics cover a single page of search candidates, with at most 20 candidates per page. Region currently applies to the trends endpoint. The combined popularity score retains the original plan's weighted formula for likes, reposts, replies, and views.

Watched topics support a keyword, minimum likes, language, base interval, and enable/pause controls. The Worker checks topics that are due, reads through the same posts-list service, and records the most recent successful check time. Failed upstream fetches do not produce a false successful update time. The interval doubles when budget usage reaches 70%; paid checks pause at 100%.

## Media and Publishing

Images are limited to at most four distinct JPG, PNG, or WEBP files, no more than 5 MiB per file and no more than 40 million pixels. The server checks the declared MIME type against file contents and verifies complete decoding with Sharp. Original files are retained for publishing.

Files and metadata are saved under random internal UUIDs in `UPLOAD_DIR`; user filenames are not used to construct paths. Preview, ALT updates, and deletion all require authentication and mode validation. Images referenced by drafts, publishing records, or non-cancelled schedules cannot be deleted. Media locks coordinate reference creation, editing, and deletion.

Changing ALT text increments the media version. The browser's publishing identifier includes the text, link strategy, media order, ALT/version, and scheduled time, and is retained separately by mode and administrator account. Restoring an invalid attachment blocks submission until the user selects it again or explicitly removes it.

Immediate publishing follows this sequence:

1. Validate the text, internal media identifiers, current mode, versions, and file contents. Image-only posts with no text are allowed.
2. Fix the credential snapshot for this logical publishing operation and reserve the combined budget for image uploads, ALT, the main post, and an optional reply.
3. Save the idempotent task, upload images and set ALT one by one, then publish the main post.
4. Send the optional reply only after the main post ID is persisted, then settle the ledger and save the result.

Live images use the official single-request `/2/media/upload` endpoint, and ALT uses `/2/media/metadata`. Every request has a timeout; there is no unbounded status polling. Upstream media IDs come only from server-side upload results. Internal media UUIDs submitted by the browser must be resolved first.

When all post IDs have been confirmed, the operation can recover to a completed state after a temporary failure in final persistence. An unknown main-post outcome is recorded as `uncertain`; a successful main post with an unconfirmed reply is recorded as `partial`. The main post is not resent automatically.

## Scheduling and Recovery

A schedule stores a future time with a timezone, text, media, and media versions. Media is uploaded when the task runs, avoiding expiration after an early upload. The browser displays the local timezone, while the server persists the instant.

PostgreSQL task state and a unique idempotency key preserve task identity during recovery; BullMQ provides wake-ups. If the queue is temporarily unavailable, the database record is retained first and the recovery process enqueues it again. The API and Worker protect task claiming, execution, and cancellation against concurrency. Only `scheduled` and `blocked` tasks can be cancelled.

Tasks enter `blocked` when budget or credentials are unavailable and are checked again after recovery. Rate-limit rejections or upload failures for which the main post is known not to have been sent can use bounded retries at 1-, 5-, and 15-minute intervals. Each live request retains its corresponding cost estimate. Unknown main-post outcomes and partial publishing results require manual reconciliation and are not automatically sent again.

## Budget Ledger

Amounts use integer microdollars: 1 USD = 1,000,000 microdollars. Ledger months use UTC, and in-flight calls settle into the month in which they were initiated.

PostgreSQL obtains a transaction advisory lock by month and sums settled charges, uncertain costs, and in-flight reservations in the same database snapshot. Persistent reservations also read the latest saved budget, preventing stale process configuration from bypassing the cap. The API applies preferences after they are saved, and the Worker rereads configuration before each processing cycle.

A publishing operation first reserves the combined total atomically and records potentially charged exposure at each step. After a failure, only subsequent steps known not to have been attempted are released. Network timeouts, 429, 4xx, or unknown responses do not establish that a request was free. A purely local credential-check failure makes no network request, so the corresponding amount can be released. The original reserved amount remains in the audit trail.

Ledger costs marked `uncertain` retain a conservative upper bound for attempted steps. In-flight reservations left unsettled after process interruption are not automatically released either. There is currently no automatic provider reconciliation; compare against provider invoices and account records. Cost views show local estimates, not the provider's actual invoice.

According to the public general X rates checked on 2026-12-06, a text post costs $0.015, a post containing a URL costs $0.200, and a text main post plus a reply containing a link totals $0.215. All rates are server-configured. Verify the prices for your account again before enabling live mode. [X pricing](https://docs.x.com/x-api/getting-started/pricing)

TwitterAPI.io search returns at most 20 results per page. The current estimate conservatively uses the configured full-page price, and empty results are not automatically treated as free. Trend requests use a fixed `count=15`, with a separately configured total rate. [Search endpoint](https://docs.twitterapi.io/api-reference/endpoint/tweet_advanced_search), [Trends endpoint](https://docs.twitterapi.io/api-reference/endpoint/get_trends), [Pricing](https://docs.twitterapi.io/pricing)

## Credentials and Mode Isolation

`MASTER_KEY` is a 64-character hexadecimal string. Credential fields are encrypted individually with AES-256-GCM, using a random nonce, an authentication tag, and additional authenticated data bound to the service and field. The settings page saves complete replacement credentials; responses contain only masked status and the last four characters.

Encrypted records in settings take precedence over environment variables. Clearing a credential saves a disabled record that prevents fallback to environment variables. Saving a complete value enables it again. If a changed master key prevents decryption of old records, the service returns an explicit configuration error instead of making upstream requests with invalid credentials.

One logical publishing operation uses a fixed credential instance so that image uploads, ALT, the main post, and replies use the same account. A new logical operation reads the latest configuration. Connection tests have separately configured prices and pass through budget reservation. Mock checks explicitly return an “unverified” status and do not contact live services.

Mock and live modes use separate caches, bookmarks, drafts, publishing history, watched topics, schedules, queues, and browser storage. Credential configuration is currently managed by the same administrator; switching modes does not automatically switch credential stores. All Mock upstream operations use synthetic data and have zero cost.

## API Overview

The browser entry point is `/api/backend/v1/...`; the direct API entry point is `/api/v1/...`. Machine clients access the API directly using `ADMIN_TOKEN`. The Web proxy forwards only session cookies and does not forward Bearer credentials.

| Endpoint group | Routes and methods |
| --- | --- |
| Session | `GET auth/session`, `POST auth/login`, `POST auth/logout` |
| Reads | `GET hot/posts`, `GET hot/trends`, `GET search/posts` |
| Watched topics | `GET/POST keywords`, `PUT/DELETE keywords/:id` |
| Bookmarks | `GET/POST bookmarks`, `DELETE bookmarks/:id` |
| Drafts | `GET/POST drafts`, `PUT/DELETE drafts/:id` |
| Media | `POST media/upload`, `GET/PUT/DELETE media/:id`, `GET media/:id/content` |
| Publishing | `POST posts/publish`, `GET posts/tasks` |
| Scheduling | `POST posts/schedule`, `GET posts/scheduled`, `DELETE posts/scheduled/:id` |
| Costs | `GET billing/summary`, `GET billing/usage` |
| Preferences and status | `GET settings`, `GET/PATCH preferences` |
| Credentials | `GET settings/credentials`, `PUT/DELETE settings/credentials/:provider`, `POST settings/test-connection` |

Routes in the table are relative to the corresponding entry point. Uploads use single-file `multipart/form-data`; other write requests use JSON. Media IDs are internal UUIDs generated by the service. Publishing and scheduling requests submit `mediaIds` and matching `mediaVersions`. Scheduling uses a separate timezone-qualified `scheduledAt` field.

Posts lists support `limit=10|20`, `lang`, `minLikes`, `sortBy=score|likes|views|retweets`, `windowHours=24|168`, `excludeReplies=true|false`, `excludeRetweets=true|false`, `woeid`, and `forceRefresh=true|false`. Search additionally requires `q`. The monthly ledger supports `month=YYYY-MM`.

## Validation and Live Runtime Scope

Tests cover domain services, HTTP routes, PostgreSQL/Redis concurrency, scheduling recovery, and browser workflows. For environments and the latest recorded results, see [Testing](testing.md).

Live API adapters, protocols, and error branches in automated tests are verified using injected clients. Before production use, verify service permissions, actual prices, network connectivity, and account behavior in your own target deployment environment.
