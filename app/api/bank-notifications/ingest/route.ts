import { NextResponse } from "next/server";
import { z } from "zod";
import { BANK_PACKAGES } from "@/lib/bankNotifications/parse";
import { BankNotificationError, deviceForToken, ingestNotification } from "@/lib/bankNotifications/store";

const schema = z.object({
  packageName: z.string().min(1).max(200),
  title: z.string().max(500).nullish(),
  text: z.string().max(4000).nullish(),
  postedAt: z.number().int().positive(),
});

/** Dipanggil aplikasi Android SLM setiap ada notifikasi dari aplikasi bank. Kunci: token HP di header Authorization. */
export async function POST(request: Request) {
  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ?? null;
  const device = await deviceForToken(token);
  if (!device) return NextResponse.json({ success: false, message: "HP belum terhubung atau sudah dicabut." }, { status: 401 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "Data notifikasi tidak lengkap." }, { status: 400 });
  try {
    const result = await ingestNotification(device.id, { ...parsed.data, postedAt: new Date(parsed.data.postedAt) });
    // Daftar aplikasi bank dikirim balik supaya aplikasi bisa ikut diperbarui tanpa APK baru.
    return NextResponse.json({ success: true, data: { stored: result.stored, packages: Object.keys(BANK_PACKAGES) } });
  } catch (error) {
    if (error instanceof BankNotificationError) return NextResponse.json({ success: false, message: error.message }, { status: error.status });
    throw error;
  }
}
