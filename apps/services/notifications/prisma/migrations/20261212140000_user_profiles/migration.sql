-- CreateTable
CREATE TABLE "user_profiles" (
    "userId" UUID NOT NULL,
    "username" TEXT,
    "usernameVersion" INTEGER NOT NULL DEFAULT -1,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "statusVersion" INTEGER NOT NULL DEFAULT -1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "user_profiles_pkey" PRIMARY KEY ("userId")
);

