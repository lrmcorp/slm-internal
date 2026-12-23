import { NextResponse } from "next/server";
import { z } from "zod";
import { hasRole } from "@/lib/auth/roles";
import { getCurrentUser } from "@/lib/auth/session";
import { createPurchaseRequest, TokoBawahError } from "@/lib/tokoBawah/store";

const schema = z.object({
  note: z.string().max(500).optional(),
  items: z.array(z.object({ sku: z.string().trim().min(1), quantity: z.coerce.number().positive() })).min(1).max(100)
});

/** Owner/Admin: Purchase Request stok ke toko bawah (tanpa penjualan). */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!hasRole(user, "OWNER") && !hasRole(user, "SUPERVISOR") && !hasRole(user, "ADMIN")) {
    return NextResponse.json({ success: false, message: "Hanya owner dan admin yang bisa membuat Purchase Request." }, { status: 403 });
  }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "Isi barang dan jumlahnya." }, { status: 400 });
  try {
    return NextResponse.json({ success: true, data: await createPurchaseRequest(parsed.data, user) });
  } catch (error) {
    return NextResponse.json({ success: false, message: error instanceof Error ? error.message : "Gagal." }, { status: error instanceof TokoBawahError ? error.status : 500 });
  }
}
