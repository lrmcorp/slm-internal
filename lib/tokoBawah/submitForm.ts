import "server-only";
import { z } from "zod";

const linesSchema = z.array(z.object({ requestId: z.string().min(1), supplied: z.number().min(0).max(1_000_000) })).min(1).max(300);

/** Baca form kiriman toko bawah: `lines` (JSON) dan `photo` (foto nota). */
export async function parseShipmentForm(request: Request): Promise<{ ok: true; lines: z.infer<typeof linesSchema>; photo: File; name: string } | { ok: false; message: string }> {
  const form = await request.formData().catch(() => null);
  if (!form) return { ok: false, message: "Data tidak terbaca." };
  const photo = form.get("photo");
  if (!(photo instanceof File) || photo.size === 0) return { ok: false, message: "Foto nota wajib diunggah." };
  if (!photo.type.startsWith("image/")) return { ok: false, message: "File nota harus berupa foto." };
  let raw: unknown = null;
  try { raw = JSON.parse(String(form.get("lines") ?? "")); } catch { raw = null; }
  const lines = linesSchema.safeParse(raw);
  if (!lines.success) return { ok: false, message: "Isi jumlah minimal satu barang." };
  const name = String(form.get("name") ?? "").trim().slice(0, 60);
  return { ok: true, lines: lines.data, photo, name };
}
