import "server-only";
import { randomBytes, timingSafeEqual } from "crypto";
import { prisma } from "@/lib/db/prisma";

const KEY = "toko_bawah";

export type TokoBawahSettings = {
  /** Nomor WhatsApp toko bawah (format 62…). Kosong = pesanan tidak dikirim otomatis. */
  phone: string;
  /** Kunci link khusus toko bawah. */
  token: string;
  /** Alamat aplikasi untuk link di pesan WA, mis. https://mkr.lrmslm.com */
  baseUrl: string;
};

const newToken = () => randomBytes(18).toString("base64url");

export async function getTokoBawahSettings(): Promise<TokoBawahSettings> {
  // Gagal membaca database tidak boleh dianggap "belum diatur": link lama akan tertimpa token baru.
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } });
  let parsed: Partial<TokoBawahSettings> = {};
  try { parsed = row ? JSON.parse(row.value) : {}; } catch { parsed = {}; }
  const settings = { phone: parsed.phone ?? "", token: parsed.token ?? "", baseUrl: parsed.baseUrl ?? "" };
  if (!settings.token) {
    settings.token = newToken();
    await saveTokoBawahSettings(settings).catch(() => undefined);
  }
  return settings;
}

export async function saveTokoBawahSettings(settings: TokoBawahSettings, user?: { id: string; name: string }) {
  await prisma.appSetting.upsert({
    where: { key: KEY },
    create: { key: KEY, value: JSON.stringify(settings), description: "Nomor WA dan link toko bawah", updatedByUserId: user?.id, updatedByNameSnapshot: user?.name },
    update: { value: JSON.stringify(settings), updatedByUserId: user?.id, updatedByNameSnapshot: user?.name }
  });
}

export async function resetTokoBawahToken(user: { id: string; name: string }) {
  const settings = await getTokoBawahSettings();
  const next = { ...settings, token: newToken() };
  await saveTokoBawahSettings(next, user);
  return next;
}

export async function isValidTokoBawahToken(token: string) {
  const { token: expected } = await getTokoBawahSettings();
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function tokoBawahLink(settings: Pick<TokoBawahSettings, "baseUrl" | "token">) {
  return `${settings.baseUrl.replace(/\/$/, "")}/toko-bawah/${settings.token}`;
}
