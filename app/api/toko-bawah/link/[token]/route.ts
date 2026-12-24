import { NextResponse } from "next/server";
import { listOpenRequests, submitShipment, TokoBawahError } from "@/lib/tokoBawah/store";
import { isValidTokoBawahToken } from "@/lib/tokoBawah/settings";
import { parseShipmentForm } from "@/lib/tokoBawah/submitForm";

export const maxDuration = 60;

const denied = () => NextResponse.json({ success: false, message: "Link toko bawah tidak berlaku. Minta link baru ke toko atas." }, { status: 404 });

/** Link khusus toko bawah (tanpa login): hanya pesanan ke toko bawah, tanpa harga. */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!(await isValidTokoBawahToken((await params).token))) return denied();
  const data = (await listOpenRequests()).map(({ salesRecordId: _sale, ...row }) => row);
  return NextResponse.json({ success: true, data });
}

export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!(await isValidTokoBawahToken((await params).token))) return denied();
  const parsed = await parseShipmentForm(request);
  if (!parsed.ok) return NextResponse.json({ success: false, message: parsed.message }, { status: 400 });
  const name = parsed.name || "Toko bawah";
  try {
    const shipment = await submitShipment({ lines: parsed.lines, photo: parsed.photo, via: "link", name }, { id: "toko-bawah", name: `Toko bawah (${name})`, role: "VIEWER" });
    return NextResponse.json({ success: true, data: { id: shipment?.id } }, { status: 201 });
  } catch (error) {
    if (!(error instanceof TokoBawahError)) console.error("[toko-bawah] gagal", error);
    return NextResponse.json({ success: false, message: error instanceof TokoBawahError ? error.message : "Kiriman gagal disimpan." }, { status: error instanceof TokoBawahError ? error.status : 500 });
  }
}
