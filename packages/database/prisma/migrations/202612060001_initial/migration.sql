CREATE TYPE "UsageKind" AS ENUM ('read', 'write', 'trends');
CREATE TYPE "UsageStatus" AS ENUM ('reserved', 'charged', 'released', 'uncertain');
CREATE TYPE "PublishStatus" AS ENUM ('publishing', 'published', 'failed', 'uncertain', 'partial');

CREATE TABLE "watched_keywords" (
  "id" UUID NOT NULL,
  "keyword" VARCHAR(500) NOT NULL,
  "min_likes" INTEGER NOT NULL DEFAULT 100,
  "lang" VARCHAR(20) NOT NULL DEFAULT '',
  "cron_interval_min" INTEGER NOT NULL DEFAULT 120,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "last_fetched_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "watched_keywords_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "watched_keywords_keyword_lang_key" ON "watched_keywords"("keyword", "lang");

CREATE TABLE "post_snapshots" (
  "id" UUID NOT NULL,
  "source_key" TEXT NOT NULL,
  "posts" JSONB NOT NULL,
  "fetched_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "post_snapshots_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "post_snapshots_source_key_key" ON "post_snapshots"("source_key");
CREATE INDEX "post_snapshots_fetched_at_idx" ON "post_snapshots"("fetched_at" DESC);

CREATE TABLE "bookmarked_posts" (
  "id" UUID NOT NULL,
  "tweet_id" TEXT NOT NULL,
  "snapshot_data" JSONB NOT NULL,
  "note" TEXT NOT NULL DEFAULT '',
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "bookmarked_posts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "bookmarked_posts_tweet_id_key" ON "bookmarked_posts"("tweet_id");

CREATE TABLE "publish_tasks" (
  "id" UUID NOT NULL,
  "idempotency_key" TEXT NOT NULL,
  "request_hash" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "reply_content" TEXT,
  "media_paths" JSONB NOT NULL DEFAULT '[]',
  "status" "PublishStatus" NOT NULL,
  "scheduled_at" TIMESTAMPTZ(3),
  "published_tweet_id" TEXT,
  "reply_tweet_id" TEXT,
  "estimated_cost_micros" BIGINT NOT NULL,
  "error_message" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "publish_tasks_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "publish_tasks_idempotency_key_key" ON "publish_tasks"("idempotency_key");
CREATE INDEX "publish_tasks_status_scheduled_at_idx" ON "publish_tasks"("status", "scheduled_at");

CREATE TABLE "api_usage_logs" (
  "id" TEXT NOT NULL,
  "month" VARCHAR(64) NOT NULL,
  "kind" "UsageKind" NOT NULL,
  "provider" TEXT NOT NULL,
  "operation_key" TEXT NOT NULL,
  "reserved_micros" BIGINT NOT NULL,
  "cost_micros" BIGINT NOT NULL DEFAULT 0,
  "status" "UsageStatus" NOT NULL,
  "items_count" INTEGER NOT NULL DEFAULT 0,
  "cache_hit" BOOLEAN NOT NULL DEFAULT false,
  "http_status" INTEGER,
  "created_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "api_usage_logs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "api_usage_logs_nonnegative_cost" CHECK ("reserved_micros" >= 0 AND "cost_micros" >= 0 AND "items_count" >= 0)
);
CREATE INDEX "api_usage_logs_month_status_idx" ON "api_usage_logs"("month", "status");
CREATE INDEX "api_usage_logs_created_at_provider_idx" ON "api_usage_logs"("created_at" DESC, "provider");

CREATE TABLE "system_settings" (
  "key" TEXT NOT NULL,
  "value_encrypted" TEXT NOT NULL,
  "is_secret" BOOLEAN NOT NULL DEFAULT false,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "system_settings_pkey" PRIMARY KEY ("key")
);
