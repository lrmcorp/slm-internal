CREATE TABLE "TokoBawahShipment" (
    "id" TEXT NOT NULL,
    "photoUrl" TEXT NOT NULL,
    "aiStatus" TEXT NOT NULL DEFAULT 'belum',
    "aiNote" TEXT,
    "aiItems" JSONB,
    "notaNumber" TEXT,
    "submittedVia" TEXT NOT NULL,
    "submittedName" TEXT NOT NULL,
    "confirmedAt" TIMESTAMP(3),
    "confirmedName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "TokoBawahShipment_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "TokoBawahShipment_aiStatus_createdAt_idx" ON "TokoBawahShipment"("aiStatus", "createdAt");

CREATE TABLE "TokoBawahRequest" (
    "id" TEXT NOT NULL,
    "salesRecordId" TEXT NOT NULL,
    "transactionNumber" TEXT,
    "customerName" TEXT NOT NULL,
    "productRef" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "unit" TEXT,
    "saleQty" DECIMAL(18,2) NOT NULL,
    "requestedQty" DECIMAL(18,2) NOT NULL,
    "suppliedQty" DECIMAL(18,2),
    "status" TEXT NOT NULL DEFAULT 'menunggu',
    "invoiceAdjust" TEXT,
    "invoiceAdjustNote" TEXT,
    "notifiedAt" TIMESTAMP(3),
    "shipmentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "TokoBawahRequest_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TokoBawahRequest_salesRecordId_productRef_key" ON "TokoBawahRequest"("salesRecordId", "productRef");
CREATE INDEX "TokoBawahRequest_status_createdAt_idx" ON "TokoBawahRequest"("status", "createdAt");
CREATE INDEX "TokoBawahRequest_shipmentId_idx" ON "TokoBawahRequest"("shipmentId");
ALTER TABLE "TokoBawahRequest" ADD CONSTRAINT "TokoBawahRequest_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "TokoBawahShipment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
