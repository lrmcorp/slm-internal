import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth/session";
import { can, hasRole } from "@/lib/auth/roles";
import { prisma } from "@/lib/db/prisma";
import { PublishDraftError, publishDraftSale } from "@/lib/sales/publishDraft";
import { confirmPaid } from "@/lib/bankNotifications/store";

const schema = z.object({ saleIds: z.array(z.string().trim().min(1).max(100)).min(1).max(20) });

/** Admin (dan Owner): publish draft yang sudah dibayar; publish sekaligus konfirmasi, tim packing langsung dikabari. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (user.id === "unauthenticated") return NextResponse.json({ success: false, message: "Silakan login." }, { status: 401 });
  if ((!hasRole(user, "ADMIN") && user.role !== "OWNER") || !can(user, "penjualan.manage")) {
    return NextResponse.json({ success: false, message: "Hanya Admin yang bisa publish." }, { status: 403 });
  }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "Nota tidak valid." }, { status: 400 });
  // Hanya draft yang sudah terverifikasi dibayar yang boleh dipublish dari sini.
  const paid = await prisma.bankNotification.findMany({ where: { status: "cocok", salesRecordId: { in: parsed.data.saleIds } }, select: { salesRecordId: true } });
  const allowed = new Set(paid.map((p) => p.salesRecordId));
  if (parsed.data.saleIds.some((id) => !allowed.has(id))) return NextResponse.json({ success: false, message: "Nota ini belum terverifikasi dibayar." }, { status: 409 });
  try {
    for (const id of parsed.data.saleIds) await publishDraftSale(id);
    await confirmPaid(parsed.data.saleIds, { id: user.id, name: user.name }).catch(() => undefined);
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof PublishDraftError) return NextResponse.json({ success: false, message: error.message }, { status: error.status });
    const message = error instanceof Error && error.message ? error.message : "Gagal publish draft.";
    return NextResponse.json({ success: false, message: `Gagal publish: ${message}` }, { status: 500 });
  }
}
