-- Purchase Request ke toko bawah: pesanan stok dari user, tanpa penjualan.
CREATE TABLE IF NOT EXISTS "TokoBawahPurchaseRequest" (
  "id" TEXT NOT NULL,
  "number" TEXT NOT NULL,
  "createdById" TEXT NOT NULL,
  "createdByName" TEXT NOT NULL,
  "note" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TokoBawahPurchaseRequest_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "TokoBawahPurchaseRequest_number_key" ON "TokoBawahPurchaseRequest"("number");

ALTER TABLE "TokoBawahRequest" ALTER COLUMN "salesRecordId" DROP NOT NULL;
ALTER TABLE "TokoBawahRequest" ADD COLUMN IF NOT EXISTS "purchaseRequestId" TEXT;
ALTER TABLE "TokoBawahRequest" ADD COLUMN IF NOT EXISTS "receivedAt" TIMESTAMP(3);
ALTER TABLE "TokoBawahRequest" ADD COLUMN IF NOT EXISTS "receivedName" TEXT;
ALTER TABLE "TokoBawahRequest" ADD COLUMN IF NOT EXISTS "stockInReference" TEXT;
CREATE INDEX IF NOT EXISTS "TokoBawahRequest_purchaseRequestId_idx" ON "TokoBawahRequest"("purchaseRequestId");
DO $$ BEGIN
  ALTER TABLE "TokoBawahRequest" ADD CONSTRAINT "TokoBawahRequest_purchaseRequestId_fkey"
    FOREIGN KEY ("purchaseRequestId") REFERENCES "TokoBawahPurchaseRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
