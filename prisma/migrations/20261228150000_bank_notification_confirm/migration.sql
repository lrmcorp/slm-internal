ALTER TABLE "BankNotification" ADD COLUMN IF NOT EXISTS "confirmedAt" TIMESTAMP(3);
ALTER TABLE "BankNotification" ADD COLUMN IF NOT EXISTS "confirmedByName" TEXT;
