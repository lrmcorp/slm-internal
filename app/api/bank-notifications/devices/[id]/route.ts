import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { BankNotificationError, revokeDevice } from "@/lib/bankNotifications/store";

/** Owner: cabut akses HP. Notifikasi dari HP itu langsung ditolak. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (user.role !== "OWNER") return NextResponse.json({ success: false, message: "Hanya untuk Owner." }, { status: 403 });
  try {
    await revokeDevice((await params).id);
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof BankNotificationError) return NextResponse.json({ success: false, message: error.message }, { status: error.status });
    throw error;
  }
}
