ALTER TABLE "BankNotificationDevice" ALTER COLUMN "tokenHash" DROP NOT NULL;
ALTER TABLE "BankNotificationDevice" ADD COLUMN IF NOT EXISTS "pairingCodeHash" TEXT;
ALTER TABLE "BankNotificationDevice" ADD COLUMN IF NOT EXISTS "pairingExpiresAt" TIMESTAMP(3);
ALTER TABLE "BankNotificationDevice" ADD COLUMN IF NOT EXISTS "pairedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX IF NOT EXISTS "BankNotificationDevice_pairingCodeHash_key" ON "BankNotificationDevice"("pairingCodeHash");
UPDATE "BankNotificationDevice" SET "pairedAt" = "createdAt" WHERE "tokenHash" IS NOT NULL AND "pairedAt" IS NULL;
