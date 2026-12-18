import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth/session";
import { canUseSuratJalan } from "@/lib/suratJalan/access";
import { setSuratJalanMatch, SuratJalanError } from "@/lib/suratJalan/store";

const bodySchema = z.object({
  saleId: z.string().trim().min(1).max(100).nullable().optional(),
  transactionNumber: z.string().trim().max(100).nullable().optional(),
  /** Penjualannya belum dibuat: foto digantung dan Admin diingatkan. */
  waiting: z.boolean().optional()
});

/** Pasangkan surat jalan ke penjualan (saleId atau nomor nota), atau lepas dengan saleId null. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!canUseSuratJalan(user)) return NextResponse.json({ success: false, message: "Tidak punya akses Surat Jalan." }, { status: 403 });
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "Data tidak valid." }, { status: 400 });
  try {
    const { id } = await params;
    const row = await setSuratJalanMatch(id, parsed.data, user);
    return NextResponse.json({ success: true, data: { id: row.id, status: row.status } });
  } catch (error) {
    const status = error instanceof SuratJalanError ? error.status : 500;
    return NextResponse.json({ success: false, message: error instanceof Error ? error.message : "Gagal menyimpan." }, { status });
  }
}
