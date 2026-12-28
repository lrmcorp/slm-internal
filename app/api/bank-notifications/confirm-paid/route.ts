import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/roles";
import { BankNotificationError, confirmPaid } from "@/lib/bankNotifications/store";

const schema = z.object({ saleId: z.string().trim().min(1).max(100) });

/** Admin/packing: konfirmasi nota di menu Sudah Dibayar supaya hilang dari daftar. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (user.id === "unauthenticated") return NextResponse.json({ success: false, message: "Silakan login." }, { status: 401 });
  if (!can(user, "do.view")) return NextResponse.json({ success: false, message: "Tidak punya akses." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "Nota tidak valid." }, { status: 400 });
  try {
    await confirmPaid(parsed.data.saleId, { id: user.id, name: user.name });
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof BankNotificationError) return NextResponse.json({ success: false, message: error.message }, { status: error.status });
    throw error;
  }
}
