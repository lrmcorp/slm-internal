import { NextResponse } from "next/server";
import { penjualanSchema } from "@/lib/validation/penjualanSchema";
import { createSale } from "@/lib/api/sales";
import { can } from "@/lib/auth/roles";
import { getCurrentRole } from "@/lib/auth/session";
import { MasterDataError } from "@/lib/business/masterData";

export async function POST(request: Request) {
  if (!can(await getCurrentRole(), "penjualan.create")) return NextResponse.json({ success: false, message: "Tidak punya akses Input Penjualan." }, { status: 403 });
  const parsed = penjualanSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "Mohon lengkapi data yang wajib diisi.", code: "VALIDATION", details: parsed.error.flatten() }, { status: 400 });
  const tokoBawahError = await import("@/lib/tokoBawah/store").then(({ tokoBawahStockError }) => tokoBawahStockError(parsed.data.items)).catch(() => null);
  if (tokoBawahError) return NextResponse.json({ success: false, code: "TOKO_BAWAH_STOCK", message: tokoBawahError }, { status: 400 });
  try {
    const response = await createSale(parsed.data);
    const created = response.success && response.data && typeof response.data === "object" && !("idempotentReplay" in response.data) ? (response.data as { id?: string }).id : undefined;
    if (created) void import("@/lib/push/notify").then(({ notifyNewSale }) => notifyNewSale(created)).catch(() => undefined);
    // Barang yang dicentang "Ambil dari toko bawah" (draft maupun final) dipesan ke toko bawah lewat WhatsApp.
    if (created) void import("@/lib/tokoBawah/store").then(({ syncTokoBawahRequestsForSale }) => syncTokoBawahRequestsForSale(created)).catch(() => undefined);
    const status = response.success
      ? (response.data && typeof response.data === "object" && "idempotentReplay" in response.data ? 200 : 201)
      : response.code === "DUPLICATE_SUSPECTED" || response.code === "TRANSACTION_IN_FLIGHT"
        ? 409
        : response.code === "VALIDATION_ERROR"
          ? 400
          : 502;
    return NextResponse.json(response, { status });
  } catch (error) {
    if (error instanceof MasterDataError) {
      return NextResponse.json({ success: false, message: error.message, code: error.code }, { status: 400 });
    }
    return NextResponse.json({ success: false, message: "Penjualan gagal disimpan.", code: "SALE_CREATE_FAILED" }, { status: 500 });
  }
}
