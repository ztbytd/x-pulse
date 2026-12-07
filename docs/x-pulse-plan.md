# X-Pulse: Original Technical Development Plan

English · [简体中文](x-pulse-plan.zh-CN.md)

This document preserves the original design and its early tradeoffs. Its page count, technology choices, interfaces, prices, and planned features do not describe the current implementation. Use the [project README](../README.md), [implementation notes](implementation.md), and source code for current behavior and deployment. Recheck provider prices before enabling live services.

## 1. Background and goals

### 1.1 Background and problems

The original proposal was based on X's 2026 move from fixed monthly tiers to usage-based billing, which lowered the entry barrier for personal tools and small teams. It identified four engineering problems:

- **No single global ranking endpoint:** X did not offer an endpoint returning the global Top 10 or Top 20 posts. A tool would need trends or searches with engagement thresholds, followed by local filtering and ranking.
- **A large read/write price difference:** The proposal assumed official reads at $0.005 per external post ($0.50 for 100 posts), compared with $0.015 for a text post. Frequent ranking refreshes using official reads could exhaust a small budget.
- **A URL pricing premium:** It assumed `POST /2/tweets` charged $0.20 for a post containing any URL, more than 13 times the text-only rate. Missing a URL check could therefore cause unexpected charges.
- **Separate research and publishing workflows:** Operators and developers had to search trends, save examples, and switch back to a client to publish or schedule. References, reuse, and cost auditing were not connected.

These prices and platform statements are historical design assumptions, not current rate guidance.

### 1.2 Project goals

Build a Web workspace for X discovery and publishing with separate read/write providers, low operating costs, and a strict budget cutoff:

1. **Aggregate candidates efficiently:** Offer Top 10/20 views for broad discovery and keywords, with sorting by score, likes, and views.
2. **Keep running costs low:** Combine third-party reads, local caching, and official publishing. The design target was roughly $0.003 for a Top 20 lookup and frequent personal use within $10 per month.
3. **Make publishing controllable:** Support text, images, and scheduling, with URL cost estimates and an option to move links into the first reply.
4. **Allow service integration:** Use REST APIs and a reusable tool layer for later workflows or external AI agents.

## 2. Requirements and scope

### 2.1 Functional requirements

| ID | Module | Original requirement | Priority |
| --- | --- | --- | --- |
| F1 | Global discovery | Global/regional Top 10/20 candidates; language, 24-hour/7-day window and sorting controls; clickable trend terms. | P0 |
| F2 | Keyword radar | Top 10/20 for a keyword; minimum likes; exclude replies/reposts; save watched topics for periodic refresh. | P0 |
| F3 | Compose and scheduling | Text or up to four images; publish immediately, schedule, or save a draft; detect URLs and optionally move them to the first reply. | P0 |
| F4 | References | Bookmark posts, copy text/links, and bring a source into Compose for a new draft. | P1 |
| F5 | Cost ledger and budget controls | Estimate each read/write call; daily/monthly trends; a monthly limit and three budget states to bound accidental or repeated calls. | P0 |
| F6 | Settings and authentication | Administrator login, encrypted read/write credentials, connection checks, and configurable cache TTL. | P0 |

### 2.2 Nonfunctional requirements

- **Performance targets:** Cached ranking queries within 150 ms; uncached requests within 3.5 seconds, including the upstream provider.
- **Cost boundary:** Reuse cached results for identical queries for 15 minutes. At 100% of the monthly budget, block upstream calls and serve local cache or snapshots.
- **Security:** Encrypt provider secrets at rest; never return them in plaintext to the browser. Use idempotency to prevent duplicate posts on unreliable connections.
- **Availability:** On upstream timeouts or HTTP 429, return the last valid snapshot and show its update time.

## 3. Architecture

### 3.1 Original technology choices

| Layer | Proposed technology | Rationale |
| --- | --- | --- |
| Frontend | Next.js 15 App Router, TypeScript, Tailwind CSS, shadcn/ui | One TypeScript stack; consistent components for dense dashboards and previews. |
| State and requests | TanStack Query and Zustand | Pagination, polling, and cache invalidation; lightweight draft and budget state. |
| Backend | Node.js 22, Fastify, TypeScript, Zod | Low overhead, plugin support, and input validation with inferred types. |
| Persistence | PostgreSQL 16 and Prisma | Transactions for ledger/task consistency; JSONB for post metadata. |
| Cache and queues | Redis 7 and BullMQ | Fifteen-minute discovery cache, distributed locks, periodic refresh, and scheduled publishing. |
| Providers | TwitterAPI.io for reads; official X API v2 through `twitter-api-v2` for writes | Separate providers; the design assumed read costs at 1/33 of official reads and fixed OAuth 1.0a credentials for publishing. |
| Deployment | Docker Compose and Nginx on an overseas VPS | Single-host containers with direct access to X and provider APIs. |

### 3.2 Layers

1. **Entry and presentation — Nginx and Next.js:** HTTPS termination, reverse proxying, basic IP rate limits, and five original business views. All upstream requests pass through the backend; browser code receives no provider keys.
2. **Business services — Fastify and a BullMQ Worker:**
   - `FeedService` builds advanced queries, manages caching, scores candidates, and selects Top 10/20.
   - `PublishService` checks character counts and URL costs, coordinates media, checks idempotency locks, and enqueues schedules.
   - `BudgetGuard` checks budget before every upstream request and records its cost afterward.
3. **Provider adapters — `XGateway`:** `ReadAdapter` wraps TwitterAPI.io's `/twitter/tweet/advanced_search` and `/twitter/trends`. `WriteAdapter` wraps X's `/2/tweets` and `/2/media/upload`. A provider replacement should be confined to its adapter.
4. **Data and infrastructure — PostgreSQL and Redis:** Redis holds short-lived discovery data, cache-fill locks, and queues. PostgreSQL stores snapshots, watched keywords, publishing tasks, and audit logs.

### 3.3 Main flows and algorithms

#### Reads: cache protection and ranking

1. Normalize query parameters by trimming, lowercasing where appropriate, and using a fixed field order to produce `cacheKey`.
2. Return a Redis hit with no upstream cost.
3. On a miss, check `BudgetGuard` and acquire a Redis lock so concurrent requests do not all call the provider.
4. Fetch a candidate page of 20 posts. The design also considered two pages totaling 40 for stronger filtering. Apply the local score:

   $$\text{HotScore} = \text{Likes} \times 1.0 + \text{Retweets} \times 2.5 + \text{Replies} \times 1.8 + \frac{\text{Views}}{500}$$

5. Sort by the chosen metric, retain 10/20 results, cache them for 15 minutes, archive them to `post_snapshots`, and record usage in `api_usage_logs`.

#### Writes: URL estimates and first-reply links

1. Scan draft text for `http://`, `https://`, and short-domain patterns.
2. If a URL is found, show the pricing difference and offer:
   - **Direct publishing:** Explicit acceptance of the assumed $0.20 rate, followed by `POST /2/tweets`.
   - **Split-link publishing:** Remove trailing links from the main text, publish the text-only main post at the assumed $0.015 rate, then attach the links in a reply using its `tweet_id`. Track both steps as one BullMQ job so failures can be inspected without reposting the main post.

The original proposal called split-link publishing a saving strategy. Current estimates must include both the main post and reply; see the README for implemented behavior.

## 4. Modules and UI

### 4.1 Layout

The proposed interface used a compact light/dark administration layout designed for scanning:

- **Left navigation, 220 px:** Hot posts, Keyword radar, Compose, Usage and budget, Settings. On mobile, collapse into a drawer. A persistent monthly budget bar uses green/yellow/red states and shows estimated spend on hover.
- **Top status bar, 56 px:** Breadcrumb/title, New post shortcut, last sync time, and a manual refresh control with confirmation.
- **Fluid content, maximum 1280 px:** Restrained spacing, 1 px card borders, and soft shadows.

### 4.2 Five original pages

#### Hot posts — `/hot`

- A horizontally scrolling row of the top 15 regional trends, defaulting to global. Clicking a term opens or filters its candidates.
- Controls for Top 10/20; all/Chinese/English/Japanese; last 24 hours/7 days; minimum 500/2,000/5,000 likes; and sorting by score, likes, reposts, or views.
- A single-column feed or two-column grid:
  - Gold, silver, and bronze badges for ranks 1–3; gray ranks afterward.
  - Avatar, name, `@handle`, verification badge, and relative time.
  - Preserved line breaks, highlighted hashtags, text collapsed after five lines, and 16:9 media thumbnails with a full-size lightbox.
  - Likes, reposts, replies, views, and computed score.
  - Open original, Copy text, Bookmark, and Create from inspiration actions.
- A cache/freshness label, such as “Cached 6 minutes ago,” plus an estimated $0.003 refresh tooltip.

#### Keyword radar — `/search`

- Saved watched-topic cards, such as `AI Agent`, `Next.js`, or overseas short dramas, showing the latest high-like result, last refresh time, and view/edit/delete actions. A new-topic control configures a refresh interval, such as two hours.
- A keyword/advanced-syntax input with expandable filters: exclude replies, exclude reposts, images/videos only, minimum likes, and excluded words.
- Reused discovery cards plus a summary of Top 20 average likes, the author of the most-engaged result, and frequent related hashtags.

#### Compose and schedules — `/compose`

A 6:4 split layout stacks vertically on narrow screens.

**Left: editor**

- Text input with emoji and hashtag shortcuts; a live weighted-character indicator. The original rules count ordinary Latin characters as 1, CJK full-width characters as 2, URLs as 23, with a limit of 280.
- Up to four JPG/PNG/WEBP images, at most 5 MB each, with drag-and-drop upload/order, previews, ALT text, and removal.
- A green text/image estimate at the assumed $0.015 rate. A URL changes the banner to amber with the assumed $0.20 direct-post estimate and a switch to move links into the first reply.
- Publish now, schedule to a minute with local timezone shown, or save as draft.

**Right: preview and queues**

- An X-style text/image preview, including a separate outlined first-reply preview when links are split.
- Tabs for pending schedules, drafts, and publishing history, with status, original-post link, recorded costs, and a retry action.

#### Usage and budget — `/billing`

- Four KPIs: monthly estimated spend, read calls/cost, posts/write cost, and cache hit rate.
- Budget settings: monthly limit (initial default $10), warning threshold (70%), and fallback behavior.
- A 30-day daily read/write cost chart and paginated audit table with time, endpoint category, manual/scheduled source, result count, estimate, cache status, and HTTP status.

#### Settings — `/settings`

- Separate TwitterAPI.io and four-field OAuth 1.0a credential sections, masked except for the last four characters, with lightweight connection checks returning availability and account handle.
- Cache TTL choices of 5/15/30/60 minutes and a default region WOEID, with `1` representing global.

## 5. Original data model and API contracts

### 5.1 PostgreSQL tables

| Table | Main fields and types | Indexes and purpose |
| --- | --- | --- |
| `watched_keywords` | `id (UUID PK)`, `keyword (VARCHAR)`, `min_likes (INT)`, `lang (VARCHAR)`, `exclude_replies (BOOL)`, `cron_interval_min (INT)`, `is_active (BOOL)`, `last_fetched_at (TIMESTAMP)`, `created_at (TIMESTAMP)` | Unique `(keyword, lang)`; watched topics and refresh policies. |
| `post_snapshots` | `id (UUID PK)`, `tweet_id (VARCHAR)`, `source_type (ENUM: global / keyword)`, `source_key (VARCHAR)`, `author_handle (VARCHAR)`, `author_name (VARCHAR)`, `content (TEXT)`, `media_urls (JSONB)`, `likes (INT)`, `retweets (INT)`, `replies (INT)`, `views (INT)`, `hot_score (FLOAT)`, `tweet_created_at (TIMESTAMP)`, `fetched_at (TIMESTAMP)` | `(source_key, fetched_at DESC)` and `tweet_id`; historical fallback when cache is unavailable or budget is exhausted. |
| `bookmarked_posts` | `id (UUID PK)`, `tweet_id (VARCHAR UNIQUE)`, `snapshot_data (JSONB)`, `note (TEXT)`, `created_at (TIMESTAMP)` | Saved references and personal notes. |
| `publish_tasks` | `id (UUID PK)`, `idempotency_key (VARCHAR UNIQUE)`, `content (TEXT)`, `media_paths (JSONB)`, `has_url (BOOL)`, `split_url_to_reply (BOOL)`, `reply_url_text (TEXT)`, `status (ENUM: draft / scheduled / publishing / published / failed)`, `scheduled_at (TIMESTAMP)`, `published_tweet_id (VARCHAR)`, `reply_tweet_id (VARCHAR)`, `estimated_cost_usd (DECIMAL)`, `error_message (TEXT)`, `created_at (TIMESTAMP)` | `(status, scheduled_at)`; draft/schedule/publishing lifecycle and duplicate prevention through `idempotency_key`. |
| `api_usage_logs` | `id (BIGSERIAL PK)`, `provider (ENUM: twitterapi_io / x_official)`, `endpoint (VARCHAR)`, `trigger_source (ENUM: manual / cron / agent)`, `items_count (INT)`, `cache_hit (BOOL)`, `estimated_cost_usd (DECIMAL(10,6))`, `http_status (INT)`, `latency_ms (INT)`, `created_at (TIMESTAMP)` | `(created_at DESC, provider)`; daily/monthly usage and cache metrics. |
| `system_settings` | `key (VARCHAR PK)`, `value_encrypted (TEXT)`, `is_secret (BOOL)`, `updated_at (TIMESTAMP)` | AES-256-GCM encrypted credentials and global settings. |

### 5.2 REST contracts

| Path | Method | Parameters/body | Intended response |
| --- | --- | --- | --- |
| `/api/v1/hot/posts` | GET | `limit=10\|20`, `lang`, `minLikes`, `sortBy=score\|likes\|views`, `forceRefresh=false` | Top 10/20, `meta.fromCache`, `meta.cachedAt`, and request estimate. |
| `/api/v1/hot/trends` | GET | `woeid=1` | Regional trends, cached for 30 minutes. |
| `/api/v1/search/posts` | GET | `q`, `limit=10\|20`, `minLikes=100`, `excludeReplies=true`, `since`, `forceRefresh=false` | Locally reranked keyword results and engagement summary. |
| `/api/v1/keywords` | GET / POST | `{ keyword, minLikes, lang, cronIntervalMin }` | List/create topics and register periodic collection in BullMQ. |
| `/api/v1/posts/publish` | POST | `{ content, mediaIds, scheduledAt, allowUrl, splitUrlToReply, idempotencyKey }` | Publish or schedule; return 422 for a URL when neither URL acceptance nor splitting is enabled. |
| `/api/v1/media/upload` | POST | `multipart/form-data`, at most 5 MB per image | Stage/upload media and return internal `mediaId` and preview URL. |
| `/api/v1/billing/summary` | GET | `month=YYYY-MM` | Total and read/write costs, cache rate, budget remaining, and daily series. |
| `/api/v1/settings/test-connection` | POST | `{ provider: "twitterapi_io" \| "x_official" }` | Credential availability, account information, or error reason. |

## 6. Security and cost controls

### 6.1 Three budget states

The proposed `BudgetGuard` checks the current month's `api_usage_logs` total before all real upstream calls:

- **Normal, below 70%:** Read/write operations and scheduled refreshes run normally.
- **Warning, 70–90%:** Yellow UI warning; halve background refresh frequency, such as one hour to two hours, and extend cache TTL to 30 minutes.
- **Cutoff, at least 100%:** Reject nonessential upstream calls, show a red banner, serve the latest PostgreSQL snapshots, and pause watched-topic refreshes. An administrator can raise the monthly limit.

### 6.2 Security and rate limits

1. **Encryption at rest:** Encrypt API keys and OAuth secrets with AES-256-GCM using the server-injected `MASTER_KEY` before persistence; keep the key separate from database backups.
2. **Authentication:** Require a login even on a personal public VPS, using bcrypt and an HttpOnly Secure Cookie JWT.
3. **Refresh limits and cache locks:** Limit `forceRefresh=true` on discovery/search, for example to two calls per minute per user. Use Redis `SET NX EX` to allow one cache-filling request at a time.
4. **Bounded publishing retries:** The original plan proposed at most three BullMQ retries for 429/5xx, at 1/5/15 minutes, followed by `failed` and an error record. Current publishing also distinguishes uncertain writes; see implementation notes before retrying.

## 7. Deployment, testing, and delivery plan

### 7.1 Original deployment proposal

- **Host:** An overseas region such as Hong Kong, Singapore, or Silicon Valley; 2 CPU cores, 4 GB RAM, and 40 GB SSD, with access to `api.x.com` and `api.twitterapi.io`.
- **Containers:** One `docker-compose.yml` with Nginx, Web, API plus Worker, PostgreSQL with persistent volumes, and Redis with AOF.
- **Logs and backups:** Structured JSON logs through Fastify/Pino with daily rotation; nightly `pg_dump` through host cron, retaining 14 days.

### 7.2 Acceptance checks

The original testing proposal used `MOCK_MODE=true` in `XGateway` and recorded JSON samples for UI, ranking, pagination, and cache tests, with a development live-call target below $0.50.

Core checks:

1. Request the same keyword Top 20 twice; the second result has `fromCache=true` and costs $0.
2. Paste a URL, check its estimate, and verify the split-link flow connects the main post to its first reply.
3. Lower the budget to $0.01, trigger cutoff, and verify snapshots remain available without upstream calls.
4. Submit twice rapidly with one `idempotencyKey` and verify only one real post is created.

### 7.3 Original three-week MVP roadmap

| Phase | Timing | Deliverables |
| --- | --- | --- |
| 1 | Week 1 | Monorepo, local PostgreSQL/Redis, Prisma migrations, read/write adapters, fixtures, Redis cache/locks, budget ledger, and core API unit tests. |
| 2 | Week 2 | Navigation, login, five original pages, ranking/filtering, watched topics, split Compose view, weighted count, media preview, URL estimates/splitting, and the budget dashboard. |
| 3 | Week 3 | BullMQ refresh/publishing Worker, small live integration tests, budget acceptance, overseas deployment, HTTPS, log rotation, and backups. |

## 8. Extension points

The proposal placed discovery/search and publishing behind `FeedService` and `PublishService`. A future MCP server or webhook layer could reuse those services and their budget controls for summaries, rewritten drafts, or external agent integration. Consult the current automation implementation for functionality added after this original plan.
