CREATE TYPE "ScheduleStatus" AS ENUM ('scheduled', 'running', 'completed', 'failed', 'cancelled', 'uncertain', 'blocked');
ALTER TABLE "drafts" ADD COLUMN "media_ids" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "watched_keywords" ADD COLUMN "mode" VARCHAR(4) NOT NULL DEFAULT 'mock';
ALTER TABLE "watched_keywords" ADD CONSTRAINT "watched_keywords_mode_check" CHECK ("mode" IN ('mock', 'live'));
DROP INDEX "watched_keywords_keyword_lang_key";
CREATE UNIQUE INDEX "watched_keywords_mode_keyword_lang_key" ON "watched_keywords"("mode", "keyword", "lang");
CREATE TABLE "scheduled_posts" (
  "id" UUID NOT NULL,
  "mode" VARCHAR(4) NOT NULL,
  "content" TEXT NOT NULL,
  "allow_url" BOOLEAN NOT NULL DEFAULT false,
  "split_url_to_reply" BOOLEAN NOT NULL DEFAULT false,
  "media_ids" JSONB NOT NULL DEFAULT '[]',
  "media_versions" JSONB NOT NULL DEFAULT '[]',
  "idempotency_key" TEXT NOT NULL,
  "request_hash" TEXT NOT NULL,
  "scheduled_at" TIMESTAMPTZ(3) NOT NULL,
  "status" "ScheduleStatus" NOT NULL DEFAULT 'scheduled',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "next_attempt_at" TIMESTAMPTZ(3),
  "published_task_id" UUID,
  "error" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "scheduled_posts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "scheduled_posts_mode_check" CHECK ("mode" IN ('mock', 'live'))
);
CREATE UNIQUE INDEX "scheduled_posts_idempotency_key_key" ON "scheduled_posts"("idempotency_key");
CREATE INDEX "scheduled_posts_mode_status_scheduled_at_idx" ON "scheduled_posts"("mode", "status", "scheduled_at");
