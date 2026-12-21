import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth/session";
import { getTokoBawahSettings, resetTokoBawahToken, saveTokoBawahSettings } from "@/lib/tokoBawah/settings";

const schema = z.object({ phone: z.string().trim().max(20).regex(/^(\+?62|0)?\d{0,15}$/, "Nomor WA tidak valid.").optional(), resetLink: z.boolean().optional() });

const originOf = (request: Request) => {
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const proto = request.headers.get("x-forwarded-proto") ?? "https";
  return host ? `${proto}://${host}` : "";
};
const normalizePhone = (value: string) => {
  const digits = value.replace(/\D/g, "");
  return digits.startsWith("0") ? `62${digits.slice(1)}` : digits;
};

/** Nomor WA toko bawah dan link khusus (Owner/Supervisor). */
export async function PUT(request: Request) {
  const user = await getCurrentUser();
  if (!user || (user.role !== "OWNER" && user.role !== "SUPERVISOR")) return NextResponse.json({ success: false, message: "Khusus Owner." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: parsed.error.issues[0]?.message || "Data tidak valid." }, { status: 400 });
  let settings = parsed.data.resetLink ? await resetTokoBawahToken(user) : await getTokoBawahSettings();
  settings = { ...settings, baseUrl: originOf(request) || settings.baseUrl, ...(parsed.data.phone !== undefined ? { phone: normalizePhone(parsed.data.phone) } : {}) };
  await saveTokoBawahSettings(settings, user);
  return NextResponse.json({ success: true, data: { phone: settings.phone } });
}
