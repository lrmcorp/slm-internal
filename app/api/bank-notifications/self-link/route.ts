import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { hasRole } from "@/lib/auth/roles";
import { BANK_PACKAGES } from "@/lib/bankNotifications/parse";
import { createDevice } from "@/lib/bankNotifications/store";
import { isJakartaSunday } from "@/lib/auth/sessionToken";

/** Akun HP Notifikasi Bank (atau Owner): hubungkan HP yang sedang dipakai. Token kirim-saja, tidak bisa membaca data. */
export async function POST() {
  const user = await getCurrentUser();
  if (user.id === "unauthenticated") return NextResponse.json({ success: false, message: "Silakan login." }, { status: 401 });
  if (user.role !== "OWNER" && isJakartaSunday()) return NextResponse.json({ success: false, message: "Tidak bisa hari Minggu." }, { status: 403 });
  if (!hasRole(user, "HP_BANK") && user.role !== "OWNER") return NextResponse.json({ success: false, message: "Hanya untuk akun HP Notifikasi Bank." }, { status: 403 });
  const device = await createDevice(user.name, { id: user.id, name: user.name });
  return NextResponse.json({ success: true, data: { ...device, packages: Object.keys(BANK_PACKAGES) } });
}
