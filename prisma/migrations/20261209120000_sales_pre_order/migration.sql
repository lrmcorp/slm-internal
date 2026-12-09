-- PO (pesanan) dengan DP dan bukti bayar. Kolom baru saja; data lama tidak berubah.
ALTER TABLE "SalesRecord" ADD COLUMN "isPreOrder" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "SalesRecord" ADD COLUMN "dpProofUrl" TEXT;
