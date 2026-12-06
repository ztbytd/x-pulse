CREATE TABLE "auto_post_plans" (
  "id" UUID NOT NULL,
  "mode" VARCHAR(4) NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "archived" BOOLEAN NOT NULL DEFAULT false,
  "payload" JSONB NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "auto_post_plans_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "auto_post_plans_mode_archived_idx" ON "auto_post_plans"("mode", "archived");

CREATE TABLE "auto_post_runs" (
  "id" UUID NOT NULL,
  "plan_id" UUID NOT NULL,
  "mode" VARCHAR(4) NOT NULL,
  "day" VARCHAR(64) NOT NULL,
  "slot" INTEGER NOT NULL,
  "plan_revision" INTEGER NOT NULL,
  "scheduled_at" TIMESTAMPTZ(3) NOT NULL,
  "status" VARCHAR(20) NOT NULL,
  "payload" JSONB NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "auto_post_runs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "auto_post_runs_plan_id_day_plan_revision_slot_key" ON "auto_post_runs"("plan_id", "day", "plan_revision", "slot");
CREATE INDEX "auto_post_runs_mode_status_scheduled_at_idx" ON "auto_post_runs"("mode", "status", "scheduled_at");
CREATE INDEX "auto_post_runs_plan_id_day_idx" ON "auto_post_runs"("plan_id", "day");
ALTER TABLE "auto_post_runs" ADD CONSTRAINT "auto_post_runs_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "auto_post_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
