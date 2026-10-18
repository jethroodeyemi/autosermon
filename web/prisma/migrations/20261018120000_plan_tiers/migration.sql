-- Plan tiers: the pricing page, the workspace, the desktop app and the
-- gateway's limits all read this one table, so the owner can switch a tier
-- off (or edit its name, price, limits, features and bullets) in one place.
--
-- This is exactly what Prisma writes for the PlanTier model, so a database
-- whose tables came from `prisma db push` has all of it already. The CHECK
-- constraints and the four tiers are in the next migration,
-- 20261018120100_plan_tier_guards, which such a database still needs.

-- CreateEnum
CREATE TYPE "AllowancePeriod" AS ENUM ('WEEK', 'MONTH', 'LIFETIME');

-- CreateTable
CREATE TABLE "PlanTier" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "blurb" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "quoted" BOOLEAN NOT NULL DEFAULT false,
    "featured" BOOLEAN NOT NULL DEFAULT false,
    "priceMonthly" INTEGER NOT NULL DEFAULT 0,
    "priceYearly" INTEGER,
    "currency" TEXT NOT NULL DEFAULT 'usd',
    "stripeLookupMonthly" TEXT,
    "stripeLookupYearly" TEXT,
    "devices" INTEGER NOT NULL,
    "aiCredits" INTEGER NOT NULL,
    "creditPeriod" "AllowancePeriod" NOT NULL,
    "cloudMinutes" INTEGER NOT NULL,
    "minutePeriod" "AllowancePeriod" NOT NULL,
    "features" TEXT[],
    "bullets" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlanTier_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PlanTier_stripeLookupMonthly_key" ON "PlanTier"("stripeLookupMonthly");

-- CreateIndex
CREATE UNIQUE INDEX "PlanTier_stripeLookupYearly_key" ON "PlanTier"("stripeLookupYearly");

-- CreateIndex
CREATE INDEX "PlanTier_sortOrder_idx" ON "PlanTier"("sortOrder");
