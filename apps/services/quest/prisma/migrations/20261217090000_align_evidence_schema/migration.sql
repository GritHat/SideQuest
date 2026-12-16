-- Align the evidence schema with MANIFESTO.md §2 (`evidence`, `reviews`) and
-- with the service data ownership (ADR-16): the `notifications` service owns
-- the append-only `xp_ledger`, so the per-attempt XP guard of `quest` is
-- renamed to `xp_awards` and keeps its rows when an attempt is deleted.
-- Adds `review_idempotency_keys` for UC-05.3 (RNF-07).

ALTER TABLE "evidence_submissions" RENAME TO "evidence";
ALTER TABLE "evidence_reviews" RENAME TO "reviews";
ALTER TABLE "xp_ledger" RENAME TO "xp_awards";

ALTER TABLE "evidence" RENAME CONSTRAINT "evidence_submissions_pkey" TO "evidence_pkey";
ALTER TABLE "evidence" RENAME CONSTRAINT "evidence_submissions_attempt_id_fkey" TO "evidence_attempt_id_fkey";
ALTER TABLE "evidence" RENAME CONSTRAINT "evidence_submissions_attempt_id_objective_id_fkey" TO "evidence_attempt_id_objective_id_fkey";
ALTER INDEX "evidence_submissions_attempt_id_objective_id_submitted_at_idx" RENAME TO "evidence_attempt_id_objective_id_submitted_at_idx";

ALTER TABLE "reviews" RENAME CONSTRAINT "evidence_reviews_pkey" TO "reviews_pkey";
ALTER TABLE "reviews" RENAME CONSTRAINT "evidence_reviews_evidence_id_fkey" TO "reviews_evidence_id_fkey";
ALTER TABLE "reviews" RENAME CONSTRAINT "evidence_reviews_attempt_id_fkey" TO "reviews_attempt_id_fkey";
ALTER INDEX "evidence_reviews_evidence_id_key" RENAME TO "reviews_evidence_id_key";
ALTER INDEX "evidence_reviews_attempt_id_objective_id_reviewed_at_idx" RENAME TO "reviews_attempt_id_objective_id_reviewed_at_idx";

ALTER TABLE "xp_awards" RENAME CONSTRAINT "xp_ledger_pkey" TO "xp_awards_pkey";
ALTER TABLE "xp_awards" DROP CONSTRAINT "xp_ledger_attempt_id_fkey";
ALTER TABLE "xp_awards" ADD CONSTRAINT "xp_awards_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "attempts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER INDEX "xp_ledger_attempt_id_key" RENAME TO "xp_awards_attempt_id_key";
ALTER INDEX "xp_ledger_explorer_id_awarded_at_idx" RENAME TO "xp_awards_explorer_id_awarded_at_idx";

-- CreateTable
CREATE TABLE "review_idempotency_keys" (
    "reviewer_id" UUID NOT NULL,
    "evidence_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "attempt_id" UUID NOT NULL,

    CONSTRAINT "review_idempotency_keys_pkey" PRIMARY KEY ("reviewer_id","evidence_id","key")
);

-- CreateIndex
CREATE INDEX "review_idempotency_keys_attempt_id_idx" ON "review_idempotency_keys"("attempt_id");

-- AddForeignKey
ALTER TABLE "review_idempotency_keys" ADD CONSTRAINT "review_idempotency_keys_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
