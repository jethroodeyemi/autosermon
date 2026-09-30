-- Licensed Bible translations: the products, the purchases and the installs.
--
-- The six translations are seeded NOT on sale, with no price, no copyright
-- notice and no text. Selling a copy before the publisher has signed a licence
-- is infringement whatever is paid afterwards; scripts/bible-product.mjs is
-- what puts one on sale, once the licence exists and the publisher's text has
-- been uploaded.

-- CreateEnum
CREATE TYPE "BiblePurchaseStatus" AS ENUM ('PAID', 'REFUNDED', 'REVOKED');

-- CreateTable
CREATE TABLE "BibleProduct" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "publisher" TEXT NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'en',
    "copyright" TEXT NOT NULL DEFAULT '',
    "price" INTEGER,
    "currency" TEXT NOT NULL DEFAULT 'usd',
    "royaltyBps" INTEGER NOT NULL DEFAULT 0,
    "royaltyFixed" INTEGER NOT NULL DEFAULT 0,
    "deviceLimit" INTEGER,
    "licensedAt" TIMESTAMP(3),
    "licenceRef" TEXT,
    "onSale" BOOLEAN NOT NULL DEFAULT false,
    "storageKey" TEXT,
    "textSha256" TEXT,
    "textBytes" INTEGER,
    "verseCount" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BibleProduct_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BiblePurchase" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "userId" TEXT,
    "stripeSessionId" TEXT NOT NULL,
    "stripePaymentIntentId" TEXT,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "amountRefunded" INTEGER NOT NULL DEFAULT 0,
    "stripeFee" INTEGER,
    "feeCurrency" TEXT,
    "receiptUrl" TEXT,
    "status" "BiblePurchaseStatus" NOT NULL DEFAULT 'PAID',
    "paidAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "refundedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BiblePurchase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BibleInstall" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "firstAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "downloads" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "BibleInstall_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BiblePurchase_stripeSessionId_key" ON "BiblePurchase"("stripeSessionId");

-- CreateIndex
CREATE UNIQUE INDEX "BiblePurchase_stripePaymentIntentId_key" ON "BiblePurchase"("stripePaymentIntentId");

-- CreateIndex
CREATE INDEX "BiblePurchase_organizationId_productId_idx" ON "BiblePurchase"("organizationId", "productId");

-- CreateIndex
CREATE INDEX "BiblePurchase_productId_paidAt_idx" ON "BiblePurchase"("productId", "paidAt");

-- CreateIndex
CREATE INDEX "BibleInstall_productId_firstAt_idx" ON "BibleInstall"("productId", "firstAt");

-- CreateIndex
CREATE UNIQUE INDEX "BibleInstall_organizationId_productId_deviceId_key" ON "BibleInstall"("organizationId", "productId", "deviceId");

-- AddForeignKey
ALTER TABLE "BiblePurchase" ADD CONSTRAINT "BiblePurchase_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BiblePurchase" ADD CONSTRAINT "BiblePurchase_productId_fkey" FOREIGN KEY ("productId") REFERENCES "BibleProduct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BiblePurchase" ADD CONSTRAINT "BiblePurchase_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BibleInstall" ADD CONSTRAINT "BibleInstall_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BibleInstall" ADD CONSTRAINT "BibleInstall_productId_fkey" FOREIGN KEY ("productId") REFERENCES "BibleProduct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BibleInstall" ADD CONSTRAINT "BibleInstall_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Seed: the six the app lists under Official translations. Nothing else.
INSERT INTO "BibleProduct" ("id", "name", "publisher", "language", "onSale", "updatedAt") VALUES
  ('NKJV', 'New King James Version', 'Thomas Nelson (HarperCollins Christian Publishing)', 'en', false, CURRENT_TIMESTAMP),
  ('NIV', 'New International Version', 'Biblica', 'en', false, CURRENT_TIMESTAMP),
  ('NLT', 'New Living Translation', 'Tyndale House Publishers', 'en', false, CURRENT_TIMESTAMP),
  ('MSG', 'The Message', 'NavPress', 'en', false, CURRENT_TIMESTAMP),
  ('AMP', 'Amplified Bible', 'The Lockman Foundation', 'en', false, CURRENT_TIMESTAMP),
  ('AMPC', 'Amplified Bible, Classic Edition', 'The Lockman Foundation', 'en', false, CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;
