import "server-only";
import { Prisma } from "@prisma/client";
import type { Role } from "@/lib/auth/roles";
import { prisma } from "@/lib/db/prisma";
import { uploadReceipt } from "@/lib/opencloud/storage";
import { readSuratJalanPhoto } from "@/lib/suratJalan/extract";
import { nameSimilarity } from "@/lib/suratJalan/match";
import { applySaleQuantityCorrection, lineTotal } from "@/lib/sales/quantityCorrection";
import { sendWhatsappMessage } from "@/lib/whatsapp/whatsappClient";
import { getTokoBawahSettings, tokoBawahLink } from "@/lib/tokoBawah/settings";
import { compareShipmentWithNota, computeShortages, reduceLines, refKey, type Shortage } from "@/lib/tokoBawah/shortage";

const num = (value: Prisma.Decimal | number | null | undefined) => Number(value ?? 0);
const qty = (value: number) => value.toLocaleString("id-ID", { maximumFractionDigits: 2 });

export class TokoBawahError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

async function onHandBySku(skus: string[]) {
  const products = skus.length
    ? await prisma.inventoryProduct.findMany({
      where: { sku: { in: skus, mode: "insensitive" } },
      select: { sku: true, name: true, balances: { select: { quantity: true, location: { select: { isActive: true } } } } }
    })
    : [];
  const onHand = new Map<string, number>();
  const names = new Map<string, string>();
  for (const product of products) {
    onHand.set(refKey(product.sku), product.balances.filter((b) => b.location.isActive).reduce((sum, b) => sum + num(b.quantity), 0));
    names.set(refKey(product.sku), product.name);
  }
  return { onHand, names };
}

/**
 * Samakan daftar permintaan toko bawah dengan isi penjualan (draft maupun final).
 * Dipanggil setelah penjualan disimpan, diubah, atau dibatalkan. Tidak pernah melempar error.
 */
export async function syncTokoBawahRequestsForSale(saleId: string) {
  try {
    const sale = await prisma.salesRecord.findUnique({
      where: { id: saleId },
      select: {
        id: true, transactionNumber: true, customerName: true, approvalStatus: true, source: true, isPreOrder: true, stockReleaseStatus: true,
        items: { orderBy: { sortOrder: "asc" }, select: { productRef: true, quantity: true, unitSnapshot: true, manualProduct: true } }
      }
    });
    if (!sale) return;
    const existing = await prisma.tokoBawahRequest.findMany({ where: { salesRecordId: saleId } });
    const inactive = sale.approvalStatus === "cancelled" || sale.approvalStatus === "rejected" || sale.source === "MJ" || sale.isPreOrder;
    let shortages: Shortage[] = [];
    if (!inactive) {
      const { onHand, names } = await onHandBySku(Array.from(new Set(sale.items.map((item) => item.productRef))));
      const released = sale.approvalStatus === "approved" && (sale.stockReleaseStatus === "released" || sale.stockReleaseStatus === "already_released");
      shortages = computeShortages(sale.items.map((item) => {
        const manual = item.manualProduct && typeof item.manualProduct === "object" ? item.manualProduct as Record<string, unknown> : null;
        const name = names.get(refKey(item.productRef)) ?? (typeof manual?.name === "string" ? manual.name : item.productRef);
        return { productRef: item.productRef, name, unit: item.unitSnapshot, quantity: num(item.quantity) };
      }), onHand, released);
    }
    const byRef = new Map(shortages.map((s) => [refKey(s.productRef), s]));
    const changed: string[] = [];
    for (const row of existing) {
      if (row.status === "dikirim") continue;
      const next = byRef.get(refKey(row.productRef));
      if (!next) {
        if (row.status === "menunggu") await prisma.tokoBawahRequest.update({ where: { id: row.id }, data: { status: "batal" } });
        continue;
      }
      const grew = row.status === "batal" || next.shortage > num(row.requestedQty);
      await prisma.tokoBawahRequest.update({
        where: { id: row.id },
        data: {
          status: "menunggu", requestedQty: next.shortage, saleQty: next.saleQty, productName: next.name, unit: next.unit,
          customerName: sale.customerName, transactionNumber: sale.transactionNumber, ...(grew ? { notifiedAt: null } : {})
        }
      });
      if (grew) changed.push(row.id);
    }
    const known = new Set(existing.map((row) => refKey(row.productRef)));
    for (const s of shortages) {
      if (known.has(refKey(s.productRef))) continue;
      const created = await prisma.tokoBawahRequest.create({
        data: {
          salesRecordId: sale.id, transactionNumber: sale.transactionNumber, customerName: sale.customerName,
          productRef: s.productRef, productName: s.name, unit: s.unit, saleQty: s.saleQty, requestedQty: s.shortage
        }
      });
      changed.push(created.id);
    }
    if (changed.length) await notifyTokoBawah(changed);
  } catch (error) {
    console.error("[toko-bawah] Gagal menyamakan permintaan:", error);
  }
}

export function tokoBawahMessage(rows: { customerName: string; transactionNumber: string | null; productRef: string; productName: string; unit: string | null; requestedQty: number }[], link: string) {
  const groups = new Map<string, typeof rows>();
  for (const row of rows) {
    const key = `${row.transactionNumber ?? "-"}|${row.customerName}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const lines = ["Pesanan stok dari toko atas:"];
  for (const [key, items] of Array.from(groups.entries())) {
    const [nota, customer] = key.split("|");
    lines.push("", `${customer} (nota ${nota})`);
    for (const item of items) lines.push(`- ${item.productRef} ${item.productName}: ${qty(item.requestedQty)}${item.unit ? ` ${item.unit}` : ""}`);
  }
  lines.push("", "Isi jumlah yang tersedia dan foto notanya di:", link);
  return lines.join("\n");
}

async function notifyTokoBawah(requestIds: string[]) {
  const settings = await getTokoBawahSettings();
  if (!settings.phone || !settings.baseUrl) return;
  const rows = await prisma.tokoBawahRequest.findMany({ where: { id: { in: requestIds }, status: "menunggu" }, orderBy: { createdAt: "asc" } });
  if (!rows.length) return;
  const body = tokoBawahMessage(rows.map((row) => ({ ...row, requestedQty: num(row.requestedQty) })), tokoBawahLink(settings));
  const now = new Date().toISOString();
  const log = await sendWhatsappMessage(
    { id: "toko-bawah", name: "Toko Bawah", phoneNumber: settings.phone, isActive: true, receivesDailyReport: false, receivesStockAlert: false, receivesTempoReminder: false, createdAt: now, updatedAt: now },
    "toko_bawah_request",
    body
  );
  if (log.status === "sent") await prisma.tokoBawahRequest.updateMany({ where: { id: { in: rows.map((row) => row.id) } }, data: { notifiedAt: new Date() } });
}

export type OpenRequest = {
  id: string; salesRecordId: string; transactionNumber: string | null; customerName: string;
  productRef: string; productName: string; unit: string | null; requestedQty: number; notified: boolean; createdAt: string;
};

export async function listOpenRequests(): Promise<OpenRequest[]> {
  const rows = await prisma.tokoBawahRequest.findMany({ where: { status: "menunggu" }, orderBy: [{ createdAt: "asc" }], take: 300 });
  return rows.map((row) => ({
    id: row.id, salesRecordId: row.salesRecordId, transactionNumber: row.transactionNumber, customerName: row.customerName,
    productRef: row.productRef, productName: row.productName, unit: row.unit, requestedQty: num(row.requestedQty),
    notified: Boolean(row.notifiedAt), createdAt: row.createdAt.toISOString()
  }));
}

type Actor = { id: string; name: string; role: Role };

/**
 * Toko bawah (atau Admin atas atas nama mereka) mengisi jumlah yang dikirim dan memfoto notanya.
 * Satu kiriman boleh memuat beberapa customer. Invoice yang kurang kirim ikut diubah jumlahnya.
 */
export async function submitShipment(input: { lines: { requestId: string; supplied: number }[]; photo: File; via: "link" | "admin"; name: string }, actor: Actor) {
  const lines = input.lines.filter((line) => Number.isFinite(line.supplied) && line.supplied >= 0);
  if (!lines.length) throw new TokoBawahError("Isi jumlah minimal satu barang.");
  const requests = await prisma.tokoBawahRequest.findMany({ where: { id: { in: lines.map((line) => line.requestId) } } });
  if (requests.length !== lines.length || requests.some((row) => row.status !== "menunggu")) throw new TokoBawahError("Sebagian pesanan sudah diisi atau dibatalkan. Muat ulang halaman.", 409);
  const suppliedById = new Map(lines.map((line) => [line.requestId, Math.round(line.supplied * 100) / 100]));
  for (const row of requests) {
    if (suppliedById.get(row.id)! > num(row.requestedQty)) throw new TokoBawahError(`${row.productName} untuk ${row.customerName}: jumlah kirim melebihi pesanan (${qty(num(row.requestedQty))}).`);
  }
  const bytes = Buffer.from(await input.photo.arrayBuffer());
  const uploaded = await uploadReceipt(input.photo);
  if (!uploaded.success) throw new TokoBawahError(uploaded.message || "Foto nota gagal disimpan.", 502);

  const shipment = await prisma.$transaction(async (tx) => {
    const created = await tx.tokoBawahShipment.create({ data: { photoUrl: uploaded.data.url, submittedVia: input.via, submittedName: input.name } });
    for (const row of requests) {
      const updated = await tx.tokoBawahRequest.updateMany({
        where: { id: row.id, status: "menunggu" },
        data: { status: "dikirim", suppliedQty: suppliedById.get(row.id)!, shipmentId: created.id }
      });
      if (updated.count !== 1) throw new TokoBawahError("Sebagian pesanan sudah diisi orang lain. Muat ulang halaman.", 409);
    }
    return created;
  });

  // Invoice yang kurang kirim: jumlah barang diturunkan.
  for (const row of requests) {
    const shortfall = num(row.requestedQty) - suppliedById.get(row.id)!;
    const result = shortfall > 0 ? await adjustInvoice(row.salesRecordId, row.productRef, shortfall, actor) : { status: "tidak_perlu", note: null };
    await prisma.tokoBawahRequest.update({ where: { id: row.id }, data: { invoiceAdjust: result.status, invoiceAdjustNote: result.note } });
  }

  await checkShipmentPhoto(shipment.id, { mimeType: input.photo.type || "image/jpeg", data: bytes.toString("base64") });
  return prisma.tokoBawahShipment.findUnique({ where: { id: shipment.id } });
}

async function adjustInvoice(saleId: string, productRef: string, shortfall: number, actor: Actor): Promise<{ status: "disesuaikan" | "manual"; note: string | null }> {
  const manual = (note: string) => ({ status: "manual" as const, note });
  try {
    const row = await prisma.salesRecord.findUnique({ where: { id: saleId }, include: { items: { orderBy: { sortOrder: "asc" } } } });
    if (!row) return manual("Penjualan tidak ditemukan.");
    const lines = row.items.filter((item) => refKey(item.productRef) === refKey(productRef)).map((item) => ({ ...item, quantity: num(item.quantity) }));
    const plan = reduceLines(lines, shortfall);
    const newQtyById = new Map(plan.map((p) => [p.id, p.newQty]));
    const remaining = row.items.filter((item) => (newQtyById.get(item.id) ?? num(item.quantity)) > 0);
    if (!remaining.length) return manual("Semua barang di nota ini kosong. Batalkan nota secara manual.");
    const newTotal = Math.round(row.items.reduce((sum, item) => sum + ((newQtyById.get(item.id) ?? num(item.quantity)) > 0 ? lineTotal(newQtyById.get(item.id) ?? num(item.quantity), item) : 0), 0) * 100) / 100;
    const changeText = `${productRef} dikurangi ${qty(shortfall)} (kiriman toko bawah kurang)`;

    if (row.approvalStatus === "draft") {
      await prisma.$transaction(async (tx) => {
        for (const p of plan) {
          if (p.newQty > 0) await tx.salesRecordItem.update({ where: { id: p.id }, data: { quantity: p.newQty } });
          else await tx.salesRecordItem.delete({ where: { id: p.id } });
        }
        await tx.salesRecord.update({ where: { id: row.id }, data: { total: newTotal } });
      });
      return { status: "disesuaikan", note: changeText };
    }
    if (row.approvalStatus !== "approved") return manual(`Nota berstatus ${row.approvalStatus}.`);
    if (row.paymentMethod === "Tempo" || row.paymentMethod === "Split") return manual(`Nota ${row.paymentMethod}: ubah jumlah lewat Edit nota supaya pembayarannya ikut sesuai.`);
    if (row.syncTarget === "erp") return manual("Nota terhubung ERP: ubah jumlah lewat Edit nota.");
    if (row.source === "MJ") return manual("Invoice MJ diubah dari MJ.");
    if (await prisma.salesReturn.count({ where: { salesRecordId: row.id, status: "POSTED" } })) return manual("Nota sudah punya retur.");
    const changes = plan.map((p) => ({ line: row.items.find((item) => item.id === p.id)!, oldQty: p.oldQty, newQty: p.newQty }));
    await applySaleQuantityCorrection(row, changes, actor, {
      reason: "Kiriman toko bawah kurang",
      newTotal,
      auditReason: `Toko bawah: ${changeText}`,
      history: { key: "toko_bawah_corrections", entry: { sku: productRef, shortfall, old_total: num(row.total), new_total: newTotal } }
    });
    return { status: "disesuaikan", note: changeText };
  } catch (error) {
    console.error("[toko-bawah] Gagal mengubah invoice:", error);
    return manual("Invoice gagal diubah otomatis. Ubah lewat Edit nota.");
  }
}

/** AI membaca nota tulisan toko bawah lalu membandingkan total per barang dengan isian sistem. */
export async function checkShipmentPhoto(shipmentId: string, image: { mimeType: string; data: string }) {
  const requests = await prisma.tokoBawahRequest.findMany({ where: { shipmentId } });
  const reading = await readSuratJalanPhoto(image).catch(() => ({ success: false as const }));
  if (!reading.success || !("data" in reading) || !reading.data.items.length) {
    await prisma.tokoBawahShipment.update({ where: { id: shipmentId }, data: { aiStatus: "gagal_baca", aiNote: "Foto nota tidak terbaca. Cocokkan manual dengan foto, lalu tandai selesai." } });
    return;
  }
  const result = compareShipmentWithNota(
    requests.map((row) => ({ productRef: row.productRef, name: row.productName, unit: row.unit, supplied: num(row.suppliedQty) })),
    reading.data.items,
    nameSimilarity
  );
  await prisma.tokoBawahShipment.update({
    where: { id: shipmentId },
    data: {
      aiStatus: result.match ? "cocok" : "beda",
      aiNote: result.match ? "Nota tulisan sama dengan isian sistem." : result.problems.join("; "),
      aiItems: reading.data.items as unknown as Prisma.InputJsonValue,
      notaNumber: reading.data.notaNumber
    }
  });
}

export async function confirmShipment(id: string, user: { name: string }) {
  const row = await prisma.tokoBawahShipment.findUnique({ where: { id } });
  if (!row) throw new TokoBawahError("Kiriman tidak ditemukan.", 404);
  await prisma.tokoBawahRequest.updateMany({ where: { shipmentId: id, invoiceAdjust: "manual" }, data: { invoiceAdjust: "manual_selesai" } });
  return prisma.tokoBawahShipment.update({ where: { id }, data: { aiStatus: "cocok", confirmedAt: new Date(), confirmedName: user.name } });
}

export async function cancelRequest(id: string) {
  const updated = await prisma.tokoBawahRequest.updateMany({ where: { id, status: "menunggu" }, data: { status: "batal" } });
  if (!updated.count) throw new TokoBawahError("Pesanan sudah diisi atau dibatalkan.", 409);
}

/** Kiriman yang perlu dicek Admin: nota tidak cocok/tidak terbaca, atau invoice harus diubah manual. */
const NEEDS_CHECK: Prisma.TokoBawahShipmentWhereInput = {
  OR: [{ aiStatus: { in: ["beda", "gagal_baca", "belum"] } }, { requests: { some: { invoiceAdjust: "manual" } } }]
};

export type ShipmentRow = Awaited<ReturnType<typeof listShipments>>[number];

export async function listShipments(filter: "perlu_cek" | "semua" = "semua", take = 40) {
  const rows = await prisma.tokoBawahShipment.findMany({
    where: filter === "perlu_cek" ? NEEDS_CHECK : {},
    orderBy: { createdAt: "desc" },
    take,
    include: { requests: { orderBy: [{ customerName: "asc" }, { productRef: "asc" }] } }
  });
  return rows.map((row) => ({
    id: row.id, photoUrl: row.photoUrl, aiStatus: row.aiStatus as "belum" | "cocok" | "beda" | "gagal_baca", aiNote: row.aiNote,
    notaNumber: row.notaNumber, submittedVia: row.submittedVia, submittedName: row.submittedName, confirmedName: row.confirmedName,
    createdAt: row.createdAt.toISOString(),
    requests: row.requests.map((r) => ({
      id: r.id, salesRecordId: r.salesRecordId, transactionNumber: r.transactionNumber, customerName: r.customerName,
      productRef: r.productRef, productName: r.productName, unit: r.unit,
      requestedQty: num(r.requestedQty), suppliedQty: num(r.suppliedQty), invoiceAdjust: r.invoiceAdjust, invoiceAdjustNote: r.invoiceAdjustNote
    }))
  }));
}

/** Untuk peringatan Admin: pesanan belum diisi toko bawah, dan kiriman yang perlu dicek. */
export async function countTokoBawahAttention() {
  const [open, check] = await Promise.all([
    prisma.tokoBawahRequest.count({ where: { status: "menunggu" } }),
    prisma.tokoBawahShipment.count({ where: NEEDS_CHECK })
  ]);
  return { open, check };
}

/** Status toko bawah untuk satu penjualan (dipakai di detail nota). */
export async function tokoBawahStatusForSale(saleId: string) {
  const rows = await prisma.tokoBawahRequest.findMany({ where: { salesRecordId: saleId, status: { not: "batal" } }, include: { shipment: { select: { aiStatus: true } } } });
  return rows.map((row) => ({
    productRef: row.productRef, productName: row.productName, unit: row.unit,
    requestedQty: num(row.requestedQty), suppliedQty: row.suppliedQty == null ? null : num(row.suppliedQty),
    status: row.status as "menunggu" | "dikirim", notaStatus: row.shipment?.aiStatus ?? null, invoiceAdjust: row.invoiceAdjust, invoiceAdjustNote: row.invoiceAdjustNote
  }));
}
