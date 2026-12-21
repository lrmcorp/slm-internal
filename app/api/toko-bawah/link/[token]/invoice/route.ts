import { NextResponse } from "next/server";
import { submitInvoice, TokoBawahError } from "@/lib/tokoBawah/store";
import { isValidTokoBawahToken } from "@/lib/tokoBawah/settings";
import { parseInvoiceForm } from "@/lib/tokoBawah/submitForm";

export const maxDuration = 60;

/** Toko bawah membuat invoice dari surat jalan yang belum ditagih (lewat link, tanpa login). */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!(await isValidTokoBawahToken((await params).token))) {
    return NextResponse.json({ success: false, message: "Link toko bawah tidak berlaku. Minta link baru ke toko atas." }, { status: 404 });
  }
  const parsed = await parseInvoiceForm(request);
  if (!parsed.ok) return NextResponse.json({ success: false, message: parsed.message }, { status: 400 });
  try {
    const invoice = await submitInvoice({ shipmentIds: parsed.shipmentIds, photo: parsed.photo, name: parsed.name || "Toko bawah" });
    return NextResponse.json({ success: true, data: { id: invoice.id } }, { status: 201 });
  } catch (error) {
    if (!(error instanceof TokoBawahError)) console.error("[toko-bawah] invoice gagal", error);
    return NextResponse.json({ success: false, message: error instanceof TokoBawahError ? error.message : "Invoice gagal disimpan." }, { status: error instanceof TokoBawahError ? error.status : 500 });
  }
}
