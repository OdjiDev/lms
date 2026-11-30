-- DropIndex
DROP INDEX "media_assets_lessonId_key";

-- CreateIndex
CREATE INDEX "media_assets_lessonId_idx" ON "media_assets"("lessonId");
