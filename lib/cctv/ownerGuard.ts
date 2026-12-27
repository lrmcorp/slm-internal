import "server-only";

import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { cctvEnabledForRequest } from "@/lib/features";

/** Jawaban penolakan untuk selain Owner, atau null bila boleh lanjut. */
export async function rejectUnlessCctvOwner(): Promise<NextResponse | null> {
  const user = await getCurrentUser();
  if (user.id === "unauthenticated") return NextResponse.json({ success: false, message: "Silakan login." }, { status: 401 });
  if (user.role !== "OWNER") return NextResponse.json({ success: false, message: "Hanya untuk Owner." }, { status: 403 });
  if (!(await cctvEnabledForRequest())) return NextResponse.json({ success: false, message: "CCTV tidak aktif." }, { status: 404 });
  return null;
}
