import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { canUseSuratJalan } from "@/lib/suratJalan/access";
import { cancelRequest, TokoBawahError } from "@/lib/tokoBawah/store";

/** Batalkan satu pesanan ke toko bawah (mis. barang sudah ada dari tempat lain). */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!canUseSuratJalan(user)) return NextResponse.json({ success: false, message: "Tidak punya akses Toko Bawah." }, { status: 403 });
  try {
    await cancelRequest((await params).id);
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ success: false, message: error instanceof Error ? error.message : "Gagal." }, { status: error instanceof TokoBawahError ? error.status : 500 });
  }
}
