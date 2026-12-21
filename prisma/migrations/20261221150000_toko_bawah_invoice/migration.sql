-- CreateTable
CREATE TABLE "TokoBawahInvoice" (
    "id" TEXT NOT NULL,
    "photoUrl" TEXT NOT NULL,
    "aiStatus" TEXT NOT NULL DEFAULT 'belum',
    "aiNote" TEXT,
    "aiItems" JSONB,
    "invoiceNumber" TEXT,
    "submittedName" TEXT NOT NULL,
    "confirmedAt" TIMESTAMP(3),
    "confirmedName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TokoBawahInvoice_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "TokoBawahShipment" ADD COLUMN "invoiceId" TEXT;

-- CreateIndex
CREATE INDEX "TokoBawahInvoice_aiStatus_createdAt_idx" ON "TokoBawahInvoice"("aiStatus", "createdAt");

-- CreateIndex
CREATE INDEX "TokoBawahShipment_invoiceId_createdAt_idx" ON "TokoBawahShipment"("invoiceId", "createdAt");

-- AddForeignKey
ALTER TABLE "TokoBawahShipment" ADD CONSTRAINT "TokoBawahShipment_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "TokoBawahInvoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;
