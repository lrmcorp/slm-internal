import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { canUseSuratJalan } from "@/lib/suratJalan/access";
import { confirmShipment, TokoBawahError, unconfirmShipment } from "@/lib/tokoBawah/store";

/** Oke-kan surat jalan (sudah dicek), sekaligus menandai nota yang kurang kirim sudah diubah manual. */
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

/** Owner: batalkan tanda oke surat jalan. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (user.role !== "OWNER" && user.role !== "SUPERVISOR") return NextResponse.json({ success: false, message: "Hanya owner yang bisa membatalkan oke." }, { status: 403 });
  try {
    await unconfirmShipment((await params).id);
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ success: false, message: error instanceof Error ? error.message : "Gagal." }, { status: error instanceof TokoBawahError ? error.status : 500 });
  }
}
