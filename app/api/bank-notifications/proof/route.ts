import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth/session";
import { hasRole } from "@/lib/auth/roles";
import { BankNotificationError, uploadPaymentProof } from "@/lib/bankNotifications/store";

const schema = z.object({ saleIds: z.array(z.string().trim().min(1).max(100)).min(1).max(20), url: z.string().trim().min(1).max(2000) });

/** Admin (dan Owner) mengunggah bukti bayar untuk nota yang belum terdeteksi dibayar. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (user.id === "unauthenticated") return NextResponse.json({ success: false, message: "Silakan login." }, { status: 401 });
  if (!hasRole(user, "ADMIN") && user.role !== "OWNER") return NextResponse.json({ success: false, message: "Hanya Admin yang bisa mengunggah bukti bayar." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "Data bukti bayar tidak valid." }, { status: 400 });
  try {
    await uploadPaymentProof(parsed.data.saleIds, parsed.data.url, { id: user.id, name: user.name });
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof BankNotificationError) return NextResponse.json({ success: false, message: error.message }, { status: error.status });
    throw error;
  }
}
