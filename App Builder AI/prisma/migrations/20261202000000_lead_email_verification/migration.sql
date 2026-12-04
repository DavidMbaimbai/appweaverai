ALTER TABLE "leads"
  ADD COLUMN "email_verification_status" TEXT NOT NULL DEFAULT 'guess',
  ADD COLUMN "email_verification_evidence" JSONB,
  ADD COLUMN "email_verification_provider" TEXT,
  ADD COLUMN "email_verified_at" TIMESTAMP(3);

CREATE INDEX "leads_project_id_email_verification_status_idx"
  ON "leads"("project_id", "email_verification_status");
