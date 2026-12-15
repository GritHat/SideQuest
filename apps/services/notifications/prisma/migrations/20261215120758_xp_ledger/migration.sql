-- CreateTable
CREATE TABLE "xp_ledger" (
    "eventId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "attemptId" UUID NOT NULL,
    "missionId" UUID NOT NULL,
    "xpDelta" INTEGER NOT NULL,
    "missionsDelta" INTEGER NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "xp_ledger_pkey" PRIMARY KEY ("eventId")
);

-- CreateIndex
CREATE INDEX "xp_ledger_occurredAt_userId_idx" ON "xp_ledger"("occurredAt", "userId");

-- CreateIndex
CREATE INDEX "xp_ledger_userId_idx" ON "xp_ledger"("userId");

-- CreateIndex
CREATE INDEX "xp_ledger_attemptId_idx" ON "xp_ledger"("attemptId");
