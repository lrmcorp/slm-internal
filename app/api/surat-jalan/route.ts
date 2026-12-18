import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { canUseSuratJalan } from "@/lib/suratJalan/access";
import { createSuratJalan, SuratJalanError } from "@/lib/suratJalan/store";

export const maxDuration = 60;

/** Unggah satu foto surat jalan toko bawah; AI membaca isinya lalu mencocokkan ke penjualan. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!canUseSuratJalan(user)) return NextResponse.json({ success: false, message: "Tidak punya akses Surat Jalan." }, { status: 403 });
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return NextResponse.json({ success: false, message: "Foto tidak ditemukan." }, { status: 400 });
  if (!file.type.startsWith("image/")) return NextResponse.json({ success: false, message: "File harus berupa foto." }, { status: 400 });
  try {
    const row = await createSuratJalan(file, user);
    return NextResponse.json({ success: true, data: { id: row.id, status: row.status } }, { status: 201 });
  } catch (error) {
    const status = error instanceof SuratJalanError ? error.status : 500;
    if (!(error instanceof SuratJalanError)) console.error("[surat-jalan] gagal", error);
    return NextResponse.json({ success: false, message: error instanceof SuratJalanError ? error.message : "Surat jalan gagal disimpan." }, { status });
  }
}
