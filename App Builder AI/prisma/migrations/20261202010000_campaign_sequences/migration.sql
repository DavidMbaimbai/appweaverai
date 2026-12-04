ALTER TYPE "ProjectCampaignStatus" ADD VALUE IF NOT EXISTS 'PAUSED';

CREATE TYPE "CampaignStepKind" AS ENUM ('EMAIL', 'WAIT');
CREATE TYPE "CampaignEnrollmentStatus" AS ENUM ('ACTIVE', 'PAUSED', 'COMPLETED', 'STOPPED');

CREATE TABLE "campaign_sequence_steps" (
  "id" TEXT NOT NULL,
  "campaign_id" TEXT NOT NULL,
  "position" INTEGER NOT NULL,
  "kind" "CampaignStepKind" NOT NULL DEFAULT 'EMAIL',
  "subject" TEXT NOT NULL DEFAULT '',
  "body" TEXT NOT NULL DEFAULT '',
  "delay_hours" INTEGER NOT NULL DEFAULT 0,
  "requires_approval" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "campaign_sequence_steps_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "campaign_sequence_steps_campaign_id_position_key" ON "campaign_sequence_steps"("campaign_id","position");
CREATE INDEX "campaign_sequence_steps_campaign_id_idx" ON "campaign_sequence_steps"("campaign_id");
ALTER TABLE "campaign_sequence_steps" ADD CONSTRAINT "campaign_sequence_steps_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "project_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
