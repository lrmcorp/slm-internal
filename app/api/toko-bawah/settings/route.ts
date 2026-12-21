import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth/session";
import { getTokoBawahSettings, resetTokoBawahToken, saveTokoBawahSettings } from "@/lib/tokoBawah/settings";
import { normalizeWaNumber } from "@/lib/tokoBawah/phone";

const schema = z.object({ phone: z.string().max(40).optional(), resetLink: z.boolean().optional() });

const originOf = (request: Request) => {
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const proto = request.headers.get("x-forwarded-proto") ?? "https";
  return host ? `${proto}://${host}` : "";
};

/** Nomor WA toko bawah dan link khusus (Owner/Supervisor). */
export async function PUT(request: Request) {
  const user = await getCurrentUser();
  if (!user || (user.role !== "OWNER" && user.role !== "SUPERVISOR")) return NextResponse.json({ success: false, message: "Khusus Owner." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: parsed.error.issues[0]?.message || "Data tidak valid." }, { status: 400 });
  const phone = parsed.data.phone === undefined ? undefined : parsed.data.phone.trim() === "" ? "" : normalizeWaNumber(parsed.data.phone);
  if (phone === null) return NextResponse.json({ success: false, message: "Nomor WA tidak valid. Contoh: 0858 9433 1509 atau +62 858 9433 1509." }, { status: 400 });
  let settings = parsed.data.resetLink ? await resetTokoBawahToken(user) : await getTokoBawahSettings();
  settings = { ...settings, baseUrl: originOf(request) || settings.baseUrl, ...(phone !== undefined ? { phone } : {}) };
  await saveTokoBawahSettings(settings, user);
  return NextResponse.json({ success: true, data: { phone: settings.phone } });
}
