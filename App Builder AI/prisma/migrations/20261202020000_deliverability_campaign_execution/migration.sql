ALTER TABLE "project_campaigns"
  ADD COLUMN "time_zone" TEXT NOT NULL DEFAULT 'UTC',
  ADD COLUMN "quiet_start_hour" INTEGER NOT NULL DEFAULT 8,
  ADD COLUMN "quiet_end_hour" INTEGER NOT NULL DEFAULT 18,
  ADD COLUMN "daily_limit" INTEGER NOT NULL DEFAULT 20,
  ADD COLUMN "autopilot" BOOLEAN NOT NULL DEFAULT false;

CREATE TYPE "CampaignEnrollmentStatus" AS ENUM ('ACTIVE', 'PAUSED', 'COMPLETED', 'STOPPED');
CREATE TABLE "campaign_enrollments" (
  "id" TEXT NOT NULL,
  "campaign_id" TEXT NOT NULL,
  "lead_id" TEXT NOT NULL,
  "status" "CampaignEnrollmentStatus" NOT NULL DEFAULT 'ACTIVE',
  "current_step" INTEGER NOT NULL DEFAULT 0,
  "next_run_at" TIMESTAMP(3) NOT NULL,
  "last_draft_id" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "campaign_enrollments_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "campaign_enrollments_campaign_id_lead_id_key" ON "campaign_enrollments"("campaign_id","lead_id");
CREATE INDEX "campaign_enrollments_status_next_run_at_idx" ON "campaign_enrollments"("status","next_run_at");
CREATE INDEX "campaign_enrollments_lead_id_idx" ON "campaign_enrollments"("lead_id");
ALTER TABLE "campaign_enrollments" ADD CONSTRAINT "campaign_enrollments_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "project_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "campaign_enrollments" ADD CONSTRAINT "campaign_enrollments_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "project_email_deliverability" (
  "id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "provider" TEXT NOT NULL DEFAULT 'local',
  "daily_limit" INTEGER NOT NULL DEFAULT 20,
  "sent_count" INTEGER NOT NULL DEFAULT 0,
  "sent_date" TIMESTAMP(3),
  "warmup_day" INTEGER NOT NULL DEFAULT 0,
  "warmup_daily_limit" INTEGER NOT NULL DEFAULT 10,
  "reputation_score" INTEGER NOT NULL DEFAULT 100,
  "last_bounce_at" TIMESTAMP(3),
  "last_complaint_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "project_email_deliverability_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "project_email_deliverability_project_id_key" ON "project_email_deliverability"("project_id");
CREATE INDEX "project_email_deliverability_provider_idx" ON "project_email_deliverability"("provider");
ALTER TABLE "project_email_deliverability" ADD CONSTRAINT "project_email_deliverability_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "lead_deliverability_events" (
  "id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "lead_id" TEXT NOT NULL,
  "external_event_id" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "reason" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "lead_deliverability_events_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "lead_deliverability_events_project_id_external_event_id_key" ON "lead_deliverability_events"("project_id","external_event_id");
CREATE INDEX "lead_deliverability_events_lead_id_created_at_idx" ON "lead_deliverability_events"("lead_id","created_at");
ALTER TABLE "lead_deliverability_events" ADD CONSTRAINT "lead_deliverability_events_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "lead_deliverability_events" ADD CONSTRAINT "lead_deliverability_events_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;
