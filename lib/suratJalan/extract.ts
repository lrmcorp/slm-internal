import "server-only";
import { generateGeminiJson } from "@/lib/ai/gemini";

export type SuratJalanItem = { name: string; quantity: number; unit: string | null };
export type SuratJalanReading = { notaNumber: string | null; notaDate: string | null; items: SuratJalanItem[]; total: number | null };

const PROMPT = `Foto ini adalah nota atau surat jalan tulisan tangan dari toko grosir di Indonesia.
Baca isinya dan kembalikan JSON:
- notaNumber: nomor nota/surat jalan bila tertulis, selain itu null
- notaDate: tanggal nota dalam format YYYY-MM-DD bila tertulis, selain itu null (tahun dua digit = 20xx)
- items: daftar barang, masing-masing { name, quantity, unit }. quantity angka (1/2 = 0.5). unit seperti lusin, pak, gross, koli, pcs, atau null.
- total: total rupiah bila tertulis, selain itu null
Jangan menebak barang yang tidak terbaca. Bila foto bukan nota, items kosong.`;

const SCHEMA = {
  type: "OBJECT",
  properties: {
    notaNumber: { type: "STRING", nullable: true },
    notaDate: { type: "STRING", nullable: true },
    items: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: { name: { type: "STRING" }, quantity: { type: "NUMBER" }, unit: { type: "STRING", nullable: true } },
        required: ["name", "quantity"]
      }
    },
    total: { type: "NUMBER", nullable: true }
  },
  required: ["items"]
};

/** Baca foto surat jalan dengan Gemini. Gagal = success false, tidak melempar. */
export async function readSuratJalanPhoto(image: { mimeType: string; data: string }) {
  const result = await generateGeminiJson<Partial<SuratJalanReading>>(PROMPT, { images: [image], responseSchema: SCHEMA, timeoutMs: 45_000, temperature: 0 });
  if (!result.success || !result.data) return { success: false as const, error: result.error || "AI tidak bisa membaca foto." };
  return { success: true as const, data: normalizeReading(result.data) };
}

export function normalizeReading(raw: Partial<SuratJalanReading>): SuratJalanReading {
  const date = typeof raw.notaDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.notaDate.trim()) ? raw.notaDate.trim() : null;
  const items = Array.isArray(raw.items)
    ? raw.items
        .map((item) => ({
          name: String(item?.name ?? "").trim().slice(0, 200),
          quantity: Number(item?.quantity),
          unit: typeof item?.unit === "string" && item.unit.trim() ? item.unit.trim().slice(0, 30) : null
        }))
        .filter((item) => item.name && Number.isFinite(item.quantity) && item.quantity > 0)
        .slice(0, 50)
    : [];
  const total = Number(raw.total);
  return {
    notaNumber: typeof raw.notaNumber === "string" && raw.notaNumber.trim() ? raw.notaNumber.trim().slice(0, 60) : null,
    notaDate: date,
    items,
    total: Number.isFinite(total) && total > 0 ? total : null
  };
}
