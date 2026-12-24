import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { canUseSuratJalan } from "@/lib/suratJalan/access";
import { listOpenRequests, submitShipment, TokoBawahError } from "@/lib/tokoBawah/store";
import { parseShipmentForm } from "@/lib/tokoBawah/submitForm";

export const maxDuration = 60;

/** Pesanan ke toko bawah yang belum dibuat surat jalannya. */
export async function GET() {
  const user = await getCurrentUser();
  if (!canUseSuratJalan(user)) return NextResponse.json({ success: false, message: "Tidak punya akses Toko Bawah." }, { status: 403 });
  return NextResponse.json({ success: true, data: await listOpenRequests() });
}

/** Admin toko atas mengisi kiriman atas nama toko bawah (jumlah per barang + foto nota). */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!canUseSuratJalan(user)) return NextResponse.json({ success: false, message: "Tidak punya akses Toko Bawah." }, { status: 403 });
  const parsed = await parseShipmentForm(request);
  if (!parsed.ok) return NextResponse.json({ success: false, message: parsed.message }, { status: 400 });
  try {
    const shipment = await submitShipment({ lines: parsed.lines, photo: parsed.photo, via: "admin", name: user.name }, { id: user.id, name: user.name, role: user.role });
    return NextResponse.json({ success: true, data: { id: shipment?.id, aiStatus: shipment?.aiStatus } }, { status: 201 });
  } catch (error) {
    if (!(error instanceof TokoBawahError)) console.error("[toko-bawah] gagal", error);
    return NextResponse.json({ success: false, message: error instanceof TokoBawahError ? error.message : "Kiriman gagal disimpan." }, { status: error instanceof TokoBawahError ? error.status : 500 });
  }
}
