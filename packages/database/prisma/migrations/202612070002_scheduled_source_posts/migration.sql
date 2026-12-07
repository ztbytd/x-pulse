ALTER TABLE "scheduled_posts" ADD COLUMN "source_posts" JSONB NOT NULL DEFAULT '[]';
