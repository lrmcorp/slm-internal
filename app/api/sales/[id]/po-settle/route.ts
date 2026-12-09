import { NextResponse } from "next/server";
import { z } from "zod";
import { PreOrderSettleError, settlePreOrder } from "@/lib/sales/preOrderSettle";

const bodySchema = z.object({
  paymentMethod: z.enum(["Cash", "TF"]),
  rekeningId: z.string().trim().min(1, "Pilih rekening penerima."),
  attachmentUrl: z.string().trim().min(1, "Upload bukti bayar pelunasan.").max(500)
    .refine((value) => value.startsWith("/") || /^https?:\/\//i.test(value), "Tautan bukti bayar tidak valid."),
  notes: z.string().trim().max(500).optional()
});

/** Pelunasan PO: catat pembayaran sisa dengan bukti bayar, lalu potong stok dan buat DO. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: parsed.error.issues[0]?.message || "Data pelunasan tidak lengkap." }, { status: 400 });
  try {
    const { id } = await params;
    const data = await settlePreOrder(id, parsed.data);
    return NextResponse.json({ success: true, data });
  } catch (error) {
    const status = error instanceof PreOrderSettleError ? error.status : 500;
    return NextResponse.json({ success: false, message: error instanceof Error ? error.message : "Pelunasan PO gagal." }, { status });
  }
}
