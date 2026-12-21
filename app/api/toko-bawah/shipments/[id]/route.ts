import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { canUseSuratJalan } from "@/lib/suratJalan/access";
import { confirmShipment, TokoBawahError } from "@/lib/tokoBawah/store";

/** Tandai penjualan yang kurang kirim sudah diubah manual. */
export async function PATCH(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!canUseSuratJalan(user)) return NextResponse.json({ success: false, message: "Tidak punya akses Toko Bawah." }, { status: 403 });
  try {
    await confirmShipment((await params).id, user);
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ success: false, message: error instanceof Error ? error.message : "Gagal." }, { status: error instanceof TokoBawahError ? error.status : 500 });
  }
}
