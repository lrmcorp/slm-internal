import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { canUseSuratJalan } from "@/lib/suratJalan/access";
import { searchSalesForSuratJalan } from "@/lib/suratJalan/store";

/** Penjualan sejak hari surat jalan difoto sampai hari ini yang belum punya surat jalan, untuk dipilih manual. */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!canUseSuratJalan(user)) return NextResponse.json({ success: false, message: "Tidak punya akses Surat Jalan." }, { status: 403 });
  const url = new URL(request.url);
  const data = await searchSalesForSuratJalan(url.searchParams.get("q") ?? "", url.searchParams.get("sj") ?? undefined);
  return NextResponse.json({ success: true, data });
}
