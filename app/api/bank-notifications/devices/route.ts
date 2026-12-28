import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth/session";
import { BANK_PACKAGES } from "@/lib/bankNotifications/parse";
import { createDevice, listDevices } from "@/lib/bankNotifications/store";

async function owner() {
  const user = await getCurrentUser();
  if (user.id === "unauthenticated") return { error: NextResponse.json({ success: false, message: "Silakan login." }, { status: 401 }) };
  if (user.role !== "OWNER") return { error: NextResponse.json({ success: false, message: "Hanya untuk Owner." }, { status: 403 }) };
  return { user };
}

export async function GET() {
  const { error } = await owner();
  if (error) return error;
  return NextResponse.json({ success: true, data: await listDevices() });
}

const schema = z.object({ name: z.string().trim().min(1).max(80) });

/** Owner: hubungkan HP ini. Token hanya dikembalikan sekali untuk disimpan aplikasi Android. */
export async function POST(request: Request) {
  const { user, error } = await owner();
  if (error) return error;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "Isi nama HP." }, { status: 400 });
  const device = await createDevice(parsed.data.name, { id: user.id, name: user.name });
  return NextResponse.json({ success: true, data: { ...device, packages: Object.keys(BANK_PACKAGES) } });
}
