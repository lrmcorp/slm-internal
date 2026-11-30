import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { cctvEnabledForRequest } from "@/lib/features";
import { getCctvDashboardSummary } from "@/lib/cctv/store";

export const dynamic = "force-dynamic";

/** Ringkasan CCTV untuk dashboard Owner; dipanggil berkala oleh widget supaya status dan paket terakhir selalu terkini. */
export async function GET() {
  const user = await getCurrentUser();
  if (user.id === "unauthenticated") return NextResponse.json({ success: false, message: "Silakan login." }, { status: 401 });
  if (user.role !== "OWNER") return NextResponse.json({ success: false, message: "Hanya untuk Owner." }, { status: 403 });
  if (!(await cctvEnabledForRequest())) return NextResponse.json({ success: false, message: "CCTV tidak aktif." }, { status: 404 });
  const summary = await getCctvDashboardSummary().catch(() => null);
  if (!summary) return NextResponse.json({ success: false, message: "Ringkasan CCTV gagal dimuat." }, { status: 502 });
  return NextResponse.json({ success: true, data: summary }, { headers: { "Cache-Control": "no-store" } });
}
