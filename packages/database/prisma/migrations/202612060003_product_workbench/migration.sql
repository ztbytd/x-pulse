ALTER TABLE "bookmarked_posts" ADD COLUMN "mode" VARCHAR(4) NOT NULL DEFAULT 'mock';
ALTER TABLE "bookmarked_posts" ADD CONSTRAINT "bookmarked_posts_mode_check" CHECK ("mode" IN ('mock', 'live'));
DROP INDEX "bookmarked_posts_tweet_id_key";
CREATE UNIQUE INDEX "bookmarked_posts_mode_tweet_id_key" ON "bookmarked_posts"("mode", "tweet_id");
CREATE INDEX "bookmarked_posts_mode_created_at_idx" ON "bookmarked_posts"("mode", "created_at" DESC);

CREATE TABLE "drafts" (
  "id" UUID NOT NULL,
  "mode" VARCHAR(4) NOT NULL,
  "content" TEXT NOT NULL,
  "allow_url" BOOLEAN NOT NULL DEFAULT false,
  "split_url_to_reply" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "drafts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "drafts_mode_check" CHECK ("mode" IN ('mock', 'live'))
);
CREATE INDEX "drafts_mode_updated_at_idx" ON "drafts"("mode", "updated_at" DESC);
