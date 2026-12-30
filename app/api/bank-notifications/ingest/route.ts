import { NextResponse } from "next/server";
import { z } from "zod";
import { BANK_PACKAGES, bankAppLabel, isAllowedBankPackage } from "@/lib/bankNotifications/parse";
import { prisma } from "@/lib/db/prisma";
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
  // Setiap kiriman dari HP dicatat jamnya, juga yang tidak disimpan (uang keluar dll.), supaya terlihat HP masih aktif.
  await prisma.bankNotificationDevice.update({ where: { id: device.id }, data: { lastSeenAt: new Date() } }).catch(() => undefined);
  const body = await request.json().catch(() => null);
  // SLM 2.6: HP memberi kabar "hidup" tanpa data notifikasi; jamnya sudah dicatat di atas.
  if (body && typeof body === "object" && (body as { ping?: unknown }).ping === true) {
    console.info("[notif-bank] sinyal aplikasi");
    return NextResponse.json({ success: true, data: { stored: false, packages: Object.keys(BANK_PACKAGES) } });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ success: false, message: "Data notifikasi tidak lengkap." }, { status: 400 });
  try {
    const result = await ingestNotification(device.id, { ...parsed.data, postedAt: new Date(parsed.data.postedAt) });
    // Log server hanya memuat aplikasi dan hasilnya; judul, isi, dan nominal tidak pernah ditulis.
    const app = isAllowedBankPackage(parsed.data.packageName) ? bankAppLabel(parsed.data.packageName) : "aplikasi lain";
    console.info(`[notif-bank] ${app}: ${result.stored ? `disimpan (${result.status})` : `tidak disimpan, ${result.reason}`}`);
    // Daftar aplikasi bank dikirim balik supaya aplikasi bisa ikut diperbarui tanpa APK baru.
    return NextResponse.json({ success: true, data: { stored: result.stored, packages: Object.keys(BANK_PACKAGES) } });
  } catch (error) {
    if (error instanceof BankNotificationError) return NextResponse.json({ success: false, message: error.message }, { status: error.status });
    throw error;
  }
}
