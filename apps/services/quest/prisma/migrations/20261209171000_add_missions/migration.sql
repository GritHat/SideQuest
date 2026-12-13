-- CreateEnum
CREATE TYPE "MissionStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'WITHDRAWN', 'INVALIDATED');

-- CreateEnum
CREATE TYPE "MissionDifficulty" AS ENUM ('EASY', 'MEDIUM', 'HARD');

-- CreateEnum
CREATE TYPE "MissionMode" AS ENUM ('ORDINARY', 'SECRET_TIMED');

-- CreateEnum
CREATE TYPE "ObjectiveKind" AS ENUM ('SELF_REPORTED', 'EVIDENCE_REQUIRED');

-- CreateEnum
CREATE TYPE "EvidenceFormat" AS ENUM ('TEXT', 'IMAGE');

-- CreateTable
CREATE TABLE "missions" (
    "id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "status" "MissionStatus" NOT NULL DEFAULT 'DRAFT',
    "title" TEXT NOT NULL,
    "presentation" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "difficulty" "MissionDifficulty" NOT NULL,
    "xp" INTEGER NOT NULL,
    "mode" "MissionMode" NOT NULL DEFAULT 'ORDINARY',
    "duration_minutes" INTEGER,
    "location" geography(Point, 4326),
    "approximate_center" geography(Point, 4326),
    "approximate_radius_meters" INTEGER,
    "starts_at" TIMESTAMPTZ(6),
    "ends_at" TIMESTAMPTZ(6),
    "equipment_notes" TEXT,
    "attempts_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "published_at" TIMESTAMPTZ(6),
    "withdrawn_at" TIMESTAMPTZ(6),
    "invalidated_at" TIMESTAMPTZ(6),
    "invalidation_reason" TEXT,

    CONSTRAINT "missions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mission_objectives" (
    "id" UUID NOT NULL,
    "mission_id" UUID NOT NULL,
    "order" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "kind" "ObjectiveKind" NOT NULL DEFAULT 'SELF_REPORTED',
    "evidence_format" "EvidenceFormat",

    CONSTRAINT "mission_objectives_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "missions_author_id_idx" ON "missions"("author_id");

-- CreateIndex
CREATE INDEX "missions_status_idx" ON "missions"("status");

-- CreateIndex
CREATE INDEX "missions_location_idx" ON "missions" USING GIST ("location");

-- CreateIndex
CREATE INDEX "missions_approximate_center_idx" ON "missions" USING GIST ("approximate_center");

-- CreateIndex
CREATE INDEX "mission_objectives_mission_id_order_idx" ON "mission_objectives"("mission_id", "order");

-- AddForeignKey
ALTER TABLE "mission_objectives" ADD CONSTRAINT "mission_objectives_mission_id_fkey" FOREIGN KEY ("mission_id") REFERENCES "missions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
