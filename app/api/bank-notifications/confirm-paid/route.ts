import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth/session";
import { hasRole } from "@/lib/auth/roles";
import { BankNotificationError, confirmPaid } from "@/lib/bankNotifications/store";

const schema = z.object({ saleIds: z.array(z.string().trim().min(1).max(100)).min(1).max(50) });

/** Hanya Admin (dan Owner): konfirmasi nota di menu Sudah Dibayar supaya hilang dari daftar. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (user.id === "unauthenticated") return NextResponse.json({ success: false, message: "Silakan login." }, { status: 401 });
  if (!hasRole(user, "ADMIN") && user.role !== "OWNER") return NextResponse.json({ success: false, message: "Hanya Admin yang bisa konfirmasi." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "Nota tidak valid." }, { status: 400 });
  try {
    await confirmPaid(parsed.data.saleIds, { id: user.id, name: user.name });
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof BankNotificationError) return NextResponse.json({ success: false, message: error.message }, { status: error.status });
    throw error;
  }
}
