ALTER TABLE "publish_tasks" ADD COLUMN "mode" VARCHAR(4) NOT NULL DEFAULT 'mock';
ALTER TABLE "publish_tasks" ADD CONSTRAINT "publish_tasks_valid_mode" CHECK ("mode" IN ('mock', 'live'));
