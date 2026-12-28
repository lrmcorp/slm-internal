CREATE TABLE IF NOT EXISTS "BankNotificationDevice" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "createdById" TEXT NOT NULL,
  "createdByName" TEXT NOT NULL,
  "lastSeenAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BankNotificationDevice_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "BankNotificationDevice_tokenHash_key" ON "BankNotificationDevice"("tokenHash");

CREATE TABLE IF NOT EXISTS "BankNotification" (
  "id" TEXT NOT NULL,
  "deviceId" TEXT NOT NULL,
  "packageName" TEXT NOT NULL,
  "title" TEXT,
  "text" TEXT,
  "postedAt" TIMESTAMP(3) NOT NULL,
  "amount" DECIMAL(18,2) NOT NULL,
  "direction" TEXT NOT NULL,
  "senderName" TEXT,
  "dedupeKey" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'perlu_dicek',
  "salesRecordId" TEXT,
  "candidateSaleIds" JSONB,
  "matchedByName" TEXT,
  "matchedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BankNotification_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "BankNotification_dedupeKey_key" ON "BankNotification"("dedupeKey");
CREATE INDEX IF NOT EXISTS "BankNotification_status_postedAt_idx" ON "BankNotification"("status", "postedAt");
CREATE INDEX IF NOT EXISTS "BankNotification_salesRecordId_idx" ON "BankNotification"("salesRecordId");
DO $$ BEGIN
  ALTER TABLE "BankNotification" ADD CONSTRAINT "BankNotification_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "BankNotificationDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
