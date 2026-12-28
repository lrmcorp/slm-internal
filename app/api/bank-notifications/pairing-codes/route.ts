import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth/session";
import { createPairingCode } from "@/lib/bankNotifications/store";

const schema = z.object({ name: z.string().trim().min(1).max(80) });

/** Owner: buat kode sekali pakai (15 menit) untuk HP penerima notifikasi bank yang tidak login. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (user.id === "unauthenticated") return NextResponse.json({ success: false, message: "Silakan login." }, { status: 401 });
  if (user.role !== "OWNER") return NextResponse.json({ success: false, message: "Hanya untuk Owner." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "Isi nama HP." }, { status: 400 });
  return NextResponse.json({ success: true, data: await createPairingCode(parsed.data.name, { id: user.id, name: user.name }) });
}
