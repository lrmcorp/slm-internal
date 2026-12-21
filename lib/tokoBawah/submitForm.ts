import "server-only";
import { z } from "zod";

const linesSchema = z.array(z.object({ requestId: z.string().min(1), supplied: z.number().min(0).max(1_000_000) })).min(1).max(300);

/** Baca form surat jalan toko bawah: `lines` (JSON) dan `photo` (foto surat jalan). */
export async function parseShipmentForm(request: Request): Promise<{ ok: true; lines: z.infer<typeof linesSchema>; photo: File; name: string } | { ok: false; message: string }> {
  const form = await request.formData().catch(() => null);
  if (!form) return { ok: false, message: "Data tidak terbaca." };
  const photo = form.get("photo");
  if (!(photo instanceof File) || photo.size === 0) return { ok: false, message: "Foto surat jalan wajib diunggah." };
  if (!photo.type.startsWith("image/")) return { ok: false, message: "File surat jalan harus berupa foto." };
  let raw: unknown = null;
  try { raw = JSON.parse(String(form.get("lines") ?? "")); } catch { raw = null; }
  const lines = linesSchema.safeParse(raw);
  if (!lines.success) return { ok: false, message: "Centang minimal satu barang." };
  const name = String(form.get("name") ?? "").trim().slice(0, 60);
  return { ok: true, lines: lines.data, photo, name };
}

const shipmentIdsSchema = z.array(z.string().min(1)).min(1).max(200);

/** Baca form invoice toko bawah: `shipmentIds` (JSON) dan `photo` (foto invoice). */
export async function parseInvoiceForm(request: Request): Promise<{ ok: true; shipmentIds: string[]; photo: File; name: string } | { ok: false; message: string }> {
  const form = await request.formData().catch(() => null);
  if (!form) return { ok: false, message: "Data tidak terbaca." };
  const photo = form.get("photo");
  if (!(photo instanceof File) || photo.size === 0) return { ok: false, message: "Foto invoice wajib diunggah." };
  if (!photo.type.startsWith("image/")) return { ok: false, message: "File invoice harus berupa foto." };
  let raw: unknown = null;
  try { raw = JSON.parse(String(form.get("shipmentIds") ?? "")); } catch { raw = null; }
  const ids = shipmentIdsSchema.safeParse(raw);
  if (!ids.success) return { ok: false, message: "Pilih minimal satu surat jalan." };
  const name = String(form.get("name") ?? "").trim().slice(0, 60);
  return { ok: true, shipmentIds: ids.data, photo, name };
}
