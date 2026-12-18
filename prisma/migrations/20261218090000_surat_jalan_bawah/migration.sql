-- CreateTable
CREATE TABLE "SuratJalanBawah" (
    "id" TEXT NOT NULL,
    "photoUrl" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "notaNumber" TEXT,
    "notaDate" TEXT,
    "items" JSONB NOT NULL,
    "total" DECIMAL(18,2),
    "matchedSaleId" TEXT,
    "matchScore" DOUBLE PRECISION,
    "matchNote" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "confirmedByName" TEXT,
    "uploadedById" TEXT NOT NULL,
    "uploadedByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SuratJalanBawah_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SuratJalanBawah_status_createdAt_idx" ON "SuratJalanBawah"("status", "createdAt");

-- CreateIndex
CREATE INDEX "SuratJalanBawah_matchedSaleId_idx" ON "SuratJalanBawah"("matchedSaleId");
