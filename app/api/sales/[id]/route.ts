import { NextResponse } from "next/server";
import { can } from "@/lib/auth/roles";
import { getCurrentRole, getCurrentUser } from "@/lib/auth/session";
import { penjualanSchema } from "@/lib/validation/penjualanSchema";
import { getSalesRecord, updateSalesRecord } from "@/lib/sales/store";
import { canOpenSaleInHistory, salesHistoryTodayOnly } from "@/lib/sales/access";
import { getErpSyncSetting } from "@/lib/settings/erpSync";
import { retrySalesErpSync } from "@/lib/erpSync/salesRetry";
import { prisma } from "@/lib/db/prisma";

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!can(await getCurrentRole(), "penjualan.manage")) {
    return NextResponse.json({ success: false, message: "Tidak punya akses kelola Penjualan." }, { status: 403 });
  }
  const parsed = penjualanSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, message: "Mohon lengkapi data penjualan yang wajib diisi.", code: "VALIDATION", details: parsed.error.flatten() }, { status: 400 });
  }
  const { id } = await params;
  const before = await prisma.salesRecord.findUnique({ where: { id }, select: { approvalStatus: true } }).catch(() => null);
  const user = await getCurrentUser();
  if (salesHistoryTodayOnly(user)) {
    const sale = await getSalesRecord(id);
    if (sale && !(await canOpenSaleInHistory(user, sale))) {
      return NextResponse.json({ success: false, message: "Nota ini sudah lewat periode Admin. Minta Super Admin yang mengubah." }, { status: 403 });
    }
  }
  // Simpan otomatis dari HP lain tidak boleh mengubah transaksi yang sudah difinalkan kembali menjadi draft.
  if (parsed.data.isDraft && before && before.approvalStatus !== "draft") {
    return NextResponse.json({ success: false, code: "ALREADY_FINAL", message: "Transaksi ini sudah difinalkan, tidak bisa disimpan sebagai draft." }, { status: 409 });
  }
  const tokoBawahError = await import("@/lib/tokoBawah/store").then(({ tokoBawahStockError }) => tokoBawahStockError(parsed.data.items, id)).catch(() => null);
  if (tokoBawahError) return NextResponse.json({ success: false, code: "TOKO_BAWAH_STOCK", message: tokoBawahError }, { status: 400 });
  try {
    const data = await updateSalesRecord(id, parsed.data);
    void import("@/lib/tokoBawah/store").then(({ syncTokoBawahRequestsForSale }) => syncTokoBawahRequestsForSale(id)).catch(() => undefined);
    if (before?.approvalStatus === "draft" && !parsed.data.isDraft) {
      void import("@/lib/push/notify").then(({ notifyNewSale }) => notifyNewSale(id)).catch(() => undefined);
    }
    if (data.syncTarget === "erp" && data.syncStatus === "pending") {
      const setting = await getErpSyncSetting();
      if (setting.autoSyncAfterSalesEdit) {
        const autoSync = await retrySalesErpSync(id);
        return NextResponse.json({ success: true, data: autoSync.item || data, autoSync });
      }
    }
    return NextResponse.json({ success: true, data });
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code || "") : "";
    const name = error instanceof Error ? error.name : "";
    if (code === "P2025" && parsed.data.isDraft && before) {
      return NextResponse.json({ success: false, code: "ALREADY_FINAL", message: "Transaksi ini sudah difinalkan, tidak bisa disimpan sebagai draft." }, { status: 409 });
    }
    if (code === "SALES_NOT_FOUND" || code === "P2025") {
      return NextResponse.json({ success: false, code: "SALES_NOT_FOUND", message: "Transaksi penjualan tidak ditemukan." }, { status: 404 });
    }
    if (code === "P2022") {
      return NextResponse.json({ success: false, code: "DATABASE_MIGRATION_REQUIRED", message: "Database belum memakai struktur penjualan terbaru. Jalankan migration lalu coba kembali." }, { status: 503 });
    }
    if (code.startsWith("P") || name.startsWith("Prisma")) {
      return NextResponse.json({ success: false, code: "DATABASE_ERROR", message: "Database gagal memperbarui transaksi penjualan." }, { status: 500 });
    }
    return NextResponse.json({ success: false, code: "VALIDATION_ERROR", message: error instanceof Error ? error.message : "Transaksi penjualan gagal diperbarui." }, { status: 400 });
  }
}
