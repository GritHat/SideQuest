-- CreateEnum
CREATE TYPE "EvidenceDecision" AS ENUM ('APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "evidences" (
    "id" UUID NOT NULL,
    "attempt_id" UUID NOT NULL,
    "objective_id" UUID NOT NULL,
    "format" "EvidenceFormat" NOT NULL,
    "text_content" TEXT,
    "mime_type" TEXT,
    "size_bytes" INTEGER,
    "submitted_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "evidences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evidence_blobs" (
    "evidence_id" UUID NOT NULL,
    "data" BYTEA NOT NULL,

    CONSTRAINT "evidence_blobs_pkey" PRIMARY KEY ("evidence_id")
);

-- CreateTable
CREATE TABLE "evidence_reviews" (
    "id" UUID NOT NULL,
    "evidence_id" UUID NOT NULL,
    "reviewer_id" UUID NOT NULL,
    "decision" "EvidenceDecision" NOT NULL,
    "feedback" TEXT,
    "reviewed_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "evidence_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "evidences_attempt_id_objective_id_idx" ON "evidences"("attempt_id", "objective_id");

-- CreateIndex
CREATE UNIQUE INDEX "evidence_reviews_evidence_id_key" ON "evidence_reviews"("evidence_id");

-- AddForeignKey
ALTER TABLE "evidences" ADD CONSTRAINT "evidences_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidences" ADD CONSTRAINT "evidences_objective_id_fkey" FOREIGN KEY ("objective_id") REFERENCES "mission_objectives"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence_blobs" ADD CONSTRAINT "evidence_blobs_evidence_id_fkey" FOREIGN KEY ("evidence_id") REFERENCES "evidences"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence_reviews" ADD CONSTRAINT "evidence_reviews_evidence_id_fkey" FOREIGN KEY ("evidence_id") REFERENCES "evidences"("id") ON DELETE CASCADE ON UPDATE CASCADE;
