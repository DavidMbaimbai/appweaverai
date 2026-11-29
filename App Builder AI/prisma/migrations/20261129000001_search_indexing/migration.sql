ALTER TABLE "project_files"
  ADD COLUMN "search_text" TEXT,
  ADD COLUMN "indexed_at" TIMESTAMP(3);

CREATE INDEX "project_files_indexed_at_idx" ON "project_files"("indexed_at");
