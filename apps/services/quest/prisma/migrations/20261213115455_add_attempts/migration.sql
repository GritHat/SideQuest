-- CreateEnum
CREATE TYPE "AttemptStatus" AS ENUM ('IN_PROGRESS', 'IN_REVIEW', 'SUCCEEDED', 'ABANDONED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "ObjectiveProgressStatus" AS ENUM ('PENDING', 'SUBMITTED', 'COMPLETED', 'REJECTED');

-- CreateTable
CREATE TABLE "attempts" (
    "id" UUID NOT NULL,
    "mission_id" UUID NOT NULL,
    "explorer_id" UUID NOT NULL,
    "status" "AttemptStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "accepted_at" TIMESTAMPTZ(6) NOT NULL,
    "deadline" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attempt_objective_progress" (
    "attempt_id" UUID NOT NULL,
    "objective_id" UUID NOT NULL,
    "status" "ObjectiveProgressStatus" NOT NULL DEFAULT 'PENDING',
    "completed_at" TIMESTAMPTZ(6),

    CONSTRAINT "attempt_objective_progress_pkey" PRIMARY KEY ("attempt_id","objective_id")
);

-- CreateTable
CREATE TABLE "accept_idempotency_keys" (
    "explorer_id" UUID NOT NULL,
    "mission_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "attempt_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "accept_idempotency_keys_pkey" PRIMARY KEY ("explorer_id","mission_id","key")
);

-- CreateIndex
CREATE INDEX "attempts_explorer_id_idx" ON "attempts"("explorer_id");

-- CreateIndex
CREATE INDEX "attempts_status_deadline_idx" ON "attempts"("status", "deadline");

-- CreateIndex
CREATE UNIQUE INDEX "attempts_mission_id_explorer_id_key" ON "attempts"("mission_id", "explorer_id");

-- AddForeignKey
ALTER TABLE "attempts" ADD CONSTRAINT "attempts_mission_id_fkey" FOREIGN KEY ("mission_id") REFERENCES "missions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attempt_objective_progress" ADD CONSTRAINT "attempt_objective_progress_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attempt_objective_progress" ADD CONSTRAINT "attempt_objective_progress_objective_id_fkey" FOREIGN KEY ("objective_id") REFERENCES "mission_objectives"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accept_idempotency_keys" ADD CONSTRAINT "accept_idempotency_keys_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
