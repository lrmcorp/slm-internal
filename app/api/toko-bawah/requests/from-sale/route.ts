import { NextResponse } from "next/server";
import { z } from "zod";
import { can } from "@/lib/auth/roles";
import { getCurrentUser } from "@/lib/auth/session";
import { getSalesRecordForUser } from "@/lib/sales/access";
import { orderMissedItems, TokoBawahError } from "@/lib/tokoBawah/store";

const schema = z.object({ saleId: z.string().min(1).max(200) });

/** Pesan barang stok kosong di satu nota ke toko bawah, untuk yang belum dicentang saat input. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!can(user, "penjualan.create")) return NextResponse.json({ success: false, message: "Tidak punya akses." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "Data tidak valid." }, { status: 400 });
  try {
    const sale = await getSalesRecordForUser(parsed.data.saleId, user);
    if (!sale) return NextResponse.json({ success: false, message: "Nota tidak ditemukan." }, { status: 404 });
    return NextResponse.json({ success: true, data: { ordered: await orderMissedItems(sale) } });
  } catch (error) {
    if (error instanceof TokoBawahError) return NextResponse.json({ success: false, message: error.message }, { status: error.status });
    console.error("[toko-bawah] Gagal memesan dari nota:", error);
    return NextResponse.json({ success: false, message: "Gagal memesan. Coba lagi." }, { status: 500 });
  }
}
