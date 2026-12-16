CREATE TYPE "EvidenceDecision" AS ENUM ('APPROVED', 'REJECTED');

CREATE TABLE "evidence_submissions" (
    "id" UUID NOT NULL,
    "attempt_id" UUID NOT NULL,
    "objective_id" UUID NOT NULL,
    "submitted_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "evidence_submissions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "evidence_reviews" (
    "id" UUID NOT NULL,
    "evidence_id" UUID NOT NULL,
    "attempt_id" UUID NOT NULL,
    "objective_id" UUID NOT NULL,
    "reviewer_id" UUID NOT NULL,
    "decision" "EvidenceDecision" NOT NULL,
    "feedback" TEXT,
    "reviewed_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "evidence_reviews_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "xp_ledger" (
    "id" UUID NOT NULL,
    "attempt_id" UUID NOT NULL,
    "mission_id" UUID NOT NULL,
    "explorer_id" UUID NOT NULL,
    "xp" INTEGER NOT NULL,
    "awarded_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "xp_ledger_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "evidence_submissions_attempt_id_objective_id_submitted_at_idx"
ON "evidence_submissions"("attempt_id", "objective_id", "submitted_at");

CREATE UNIQUE INDEX "evidence_reviews_evidence_id_key"
ON "evidence_reviews"("evidence_id");
CREATE INDEX "evidence_reviews_attempt_id_objective_id_reviewed_at_idx"
ON "evidence_reviews"("attempt_id", "objective_id", "reviewed_at");

CREATE UNIQUE INDEX "xp_ledger_attempt_id_key" ON "xp_ledger"("attempt_id");
CREATE INDEX "xp_ledger_explorer_id_awarded_at_idx" ON "xp_ledger"("explorer_id", "awarded_at");

ALTER TABLE "evidence_submissions"
ADD CONSTRAINT "evidence_submissions_attempt_id_fkey"
FOREIGN KEY ("attempt_id") REFERENCES "attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "evidence_submissions"
ADD CONSTRAINT "evidence_submissions_attempt_id_objective_id_fkey"
FOREIGN KEY ("attempt_id", "objective_id")
REFERENCES "attempt_objective_progress"("attempt_id", "objective_id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "evidence_reviews"
ADD CONSTRAINT "evidence_reviews_evidence_id_fkey"
FOREIGN KEY ("evidence_id") REFERENCES "evidence_submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "evidence_reviews"
ADD CONSTRAINT "evidence_reviews_attempt_id_fkey"
FOREIGN KEY ("attempt_id") REFERENCES "attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "xp_ledger"
ADD CONSTRAINT "xp_ledger_attempt_id_fkey"
FOREIGN KEY ("attempt_id") REFERENCES "attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
