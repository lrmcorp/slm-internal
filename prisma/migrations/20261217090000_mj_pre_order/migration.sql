-- PO dari MJ untuk Daftar PO SLM.
CREATE TABLE "MjPreOrder" (
    "id" TEXT NOT NULL,
    "transactionNumber" TEXT,
    "customerName" TEXT NOT NULL,
    "customerPhone" TEXT,
    "dueDate" TEXT,
    "total" DECIMAL(18,2) NOT NULL,
    "dp" DECIMAL(18,2) NOT NULL,
    "remaining" DECIMAL(18,2) NOT NULL,
    "status" TEXT NOT NULL,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "items" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "MjPreOrder_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "MjPreOrder_status_dueDate_idx" ON "MjPreOrder"("status", "dueDate");
