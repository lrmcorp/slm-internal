CREATE TABLE IF NOT EXISTS "PaymentProof" (
  "id" TEXT NOT NULL,
  "salesRecordId" TEXT NOT NULL,
  "url" TEXT NOT NULL,
  "amount" DECIMAL(18,2) NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'menunggu',
  "uploadedById" TEXT,
  "uploadedByName" TEXT,
  "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reviewedByName" TEXT,
  "reviewedAt" TIMESTAMP(3),
  CONSTRAINT "PaymentProof_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "PaymentProof_salesRecordId_idx" ON "PaymentProof"("salesRecordId");
CREATE INDEX IF NOT EXISTS "PaymentProof_status_uploadedAt_idx" ON "PaymentProof"("status", "uploadedAt");
