import { NextResponse } from "next/server";
import { hasRole } from "@/lib/auth/roles";
import { getCurrentUser } from "@/lib/auth/session";
import { InventoryError } from "@/lib/inventory/errors";
import { receivePurchaseRequestItems, TokoBawahError } from "@/lib/tokoBawah/store";

/** Owner: terima barang Purchase Request dari satu surat jalan; jumlah kiriman masuk ke stok toko utama. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!hasRole(user, "OWNER") && !hasRole(user, "SUPERVISOR")) {
    return NextResponse.json({ success: false, message: "Hanya owner yang bisa menerima barang PR." }, { status: 403 });
  }
  try {
    return NextResponse.json({ success: true, data: await receivePurchaseRequestItems((await params).id, user) });
  } catch (error) {
    const status = error instanceof TokoBawahError ? error.status : error instanceof InventoryError ? 409 : 500;
    return NextResponse.json({ success: false, message: error instanceof Error ? error.message : "Gagal." }, { status });
  }
}
