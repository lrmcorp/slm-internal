import "server-only";
import { stockShortageForSales } from "@/lib/sales/stockShortage";
import type { Sale } from "@/lib/types/sales";
import { orderKey, orderStateForSale, type TokoBawahOrderState } from "./orderState";
import { Prisma } from "@prisma/client";
import type { Role } from "@/lib/auth/roles";
import { prisma } from "@/lib/db/prisma";
import { uploadReceipt } from "@/lib/opencloud/storage";
import { readSuratJalanPhoto } from "@/lib/suratJalan/extract";
import { nameSimilarity } from "@/lib/suratJalan/match";
import { applySaleQuantityCorrection, lineTotal } from "@/lib/sales/quantityCorrection";
import { createStockIn } from "@/lib/inventory/service";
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
      select: { sku: true, name: true, costPrice: true, balances: { select: { quantity: true, location: { select: { isActive: true } } } } }
    })
    : [];
  const onHand = new Map<string, number>();
  const names = new Map<string, string>();
  const costs = new Map<string, number>();
  for (const product of products) {
    costs.set(refKey(product.sku), num(product.costPrice));
    onHand.set(refKey(product.sku), product.balances.filter((b) => b.location.isActive).reduce((sum, b) => sum + num(b.quantity), 0));
    names.set(refKey(product.sku), product.name);
  }
  return { onHand, names, costs };
}

/**
 * "Ambil dari toko bawah" hanya boleh untuk barang yang stoknya 0 (atau belum ada di Master Barang).
 * Barang yang sudah dipilih di nota yang sama sebelumnya tidak dicek ulang (stoknya bisa berubah setelah disimpan).
 */
export async function tokoBawahStockError(items: { productRef: string; fromTokoBawah?: boolean }[], saleId?: string): Promise<string | null> {
  const flagged = items.filter((item) => item.fromTokoBawah && item.productRef?.trim());
  if (!flagged.length) return null;
  const before = saleId
    ? new Set((await prisma.salesRecordItem.findMany({ where: { salesRecordId: saleId, fromTokoBawah: true }, select: { productRef: true } })).map((r) => refKey(r.productRef)))
    : new Set<string>();
  const check = flagged.filter((item) => !before.has(refKey(item.productRef)));
  if (!check.length) return null;
  const { onHand } = await onHandBySku(Array.from(new Set(check.map((item) => item.productRef))));
  const bad = check.find((item) => (onHand.get(refKey(item.productRef)) ?? 0) > 0);
  return bad ? `${bad.productRef}: stok masih ${qty(onHand.get(refKey(bad.productRef)) ?? 0)}. Ambil dari toko bawah hanya untuk barang yang stoknya 0.` : null;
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
        id: true, transactionNumber: true, customerName: true, approvalStatus: true, source: true, isPreOrder: true, stockReleaseStatus: true, stockReleaseReference: true,
        items: { orderBy: { sortOrder: "asc" }, select: { productRef: true, quantity: true, unitSnapshot: true, manualProduct: true, fromTokoBawah: true } }
      }
    });
    if (!sale) return;
    const existing = await prisma.tokoBawahRequest.findMany({ where: { salesRecordId: saleId } });
    // Invoice dari MJ ikut: MJ menjual dari stok MKR yang sama. PO (AJ maupun MJ) tidak, karena barangnya memang belum ada.
    const inactive = sale.approvalStatus === "cancelled" || sale.approvalStatus === "rejected" || sale.isPreOrder;
    let shortages: Shortage[] = [];
    if (!inactive) {
      const { names, costs } = await onHandBySku(Array.from(new Set(sale.items.map((item) => item.productRef))));
      // Nota MKR: hanya barang yang dicentang Admin "Ambil dari toko bawah" (boleh saat stok 0) yang dipesan.
      // Invoice MJ tidak punya pilihan itu, jadi tetap memakai aturan lama: barang tanpa harga modal di Master Barang.
      const items = sale.source === "MJ"
        ? sale.items.filter((item) => {
          const key = refKey(item.productRef);
          if (!names.has(key)) return sale.approvalStatus !== "draft";
          return !((costs.get(key) ?? 0) > 0);
        })
        // Draft tersimpan otomatis saat kode barang baru masih diketik: barang yang belum ada di Master Barang menunggu nota final.
        : sale.items.filter((item) => item.fromTokoBawah && (sale.approvalStatus !== "draft" || names.has(refKey(item.productRef))));
      shortages = computeShortages(items.map((item) => {
        const manual = item.manualProduct && typeof item.manualProduct === "object" ? item.manualProduct as Record<string, unknown> : null;
        const name = names.get(refKey(item.productRef)) ?? (typeof manual?.name === "string" ? manual.name : item.productRef);
        return { productRef: item.productRef, name, unit: item.unitSnapshot, quantity: num(item.quantity) };
      }), new Map(), false);
    }
    const byRef = new Map(shortages.map((s) => [refKey(s.productRef), s]));
    const changed: string[] = [];
    for (const row of existing) {
      // "diabaikan" = owner menandai bukan pesanan toko bawah; tidak dihidupkan lagi walau nota diubah.
      if (row.status === "dikirim" || row.status === "diabaikan") continue;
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
  lines.push("", "Buat surat jalan (centang barang yang dikirim, lalu foto surat jalan) di:", link);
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
  id: string; salesRecordId: string | null; isPurchaseRequest: boolean; transactionNumber: string | null; customerName: string;
  productRef: string; productName: string; unit: string | null; requestedQty: number; notified: boolean; createdAt: string;
};

export async function listOpenRequests(): Promise<OpenRequest[]> {
  const rows = await prisma.tokoBawahRequest.findMany({ where: { status: "menunggu" }, orderBy: [{ createdAt: "asc" }], take: 300 });
  return rows.map((row) => ({
    id: row.id, salesRecordId: row.salesRecordId, isPurchaseRequest: Boolean(row.purchaseRequestId), transactionNumber: row.transactionNumber, customerName: row.customerName,
    productRef: row.productRef, productName: row.productName, unit: row.unit, requestedQty: num(row.requestedQty),
    notified: Boolean(row.notifiedAt), createdAt: row.createdAt.toISOString()
  }));
}

type Actor = { id: string; name: string; role: Role };

/**
 * Surat jalan: toko bawah (atau Admin atas atas nama mereka) mencentang barang yang dikirim,
 * mengisi jumlahnya, dan memfoto surat jalan. Satu surat jalan boleh memuat beberapa customer.
 * Penjualan yang kurang kirim ikut diubah jumlahnya.
 */
export async function submitShipment(input: { lines: { requestId: string; supplied: number }[]; photo: File; via: "link" | "admin"; name: string }, actor: Actor) {
  const lines = input.lines.filter((line) => Number.isFinite(line.supplied) && line.supplied >= 0);
  if (!lines.length) throw new TokoBawahError("Centang minimal satu barang.");
  const requests = await prisma.tokoBawahRequest.findMany({ where: { id: { in: lines.map((line) => line.requestId) } } });
  if (requests.length !== lines.length || requests.some((row) => row.status !== "menunggu")) throw new TokoBawahError("Sebagian pesanan sudah diisi atau dibatalkan. Muat ulang halaman.", 409);
  const suppliedById = new Map(lines.map((line) => [line.requestId, Math.round(line.supplied * 100) / 100]));
  for (const row of requests) {
    if (suppliedById.get(row.id)! > num(row.requestedQty)) throw new TokoBawahError(`${row.productName} untuk ${row.customerName}: jumlah kirim melebihi pesanan (${qty(num(row.requestedQty))}).`);
  }
  const uploaded = await uploadReceipt(input.photo);
  if (!uploaded.success) throw new TokoBawahError(uploaded.message || "Foto surat jalan gagal disimpan.", 502);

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
    // Purchase Request tidak punya nota penjualan, jadi tidak ada yang disesuaikan.
    const result = shortfall > 0 && row.salesRecordId ? await adjustInvoice(row.salesRecordId, row.productRef, shortfall, actor) : { status: "tidak_perlu", note: null };
    await prisma.tokoBawahRequest.update({ where: { id: row.id }, data: { invoiceAdjust: result.status, invoiceAdjustNote: result.note } });
  }

  return shipment;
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
    if (row.source === "MJ") return manual("Invoice MJ: kurangi jumlahnya lewat Edit transaksi di MJ.");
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

export type InvoiceStatus = "belum" | "cocok" | "beda" | "gagal_baca";

/**
 * Invoice: toko bawah memilih surat jalan yang belum ditagih, lalu memfoto invoice kertasnya.
 * Surat jalan yang masuk invoice hilang dari daftar "belum diinvoice".
 */
export async function submitInvoice(input: { shipmentIds: string[]; photo: File; name: string }) {
  const ids = Array.from(new Set(input.shipmentIds));
  if (!ids.length) throw new TokoBawahError("Pilih minimal satu surat jalan.");
  const shipments = await prisma.tokoBawahShipment.findMany({ where: { id: { in: ids } }, select: { id: true, invoiceId: true } });
  if (shipments.length !== ids.length || shipments.some((row) => row.invoiceId)) throw new TokoBawahError("Sebagian surat jalan sudah masuk invoice. Muat ulang halaman.", 409);
  const bytes = Buffer.from(await input.photo.arrayBuffer());
  const uploaded = await uploadReceipt(input.photo);
  if (!uploaded.success) throw new TokoBawahError(uploaded.message || "Foto invoice gagal disimpan.", 502);

  const invoice = await prisma.$transaction(async (tx) => {
    const created = await tx.tokoBawahInvoice.create({ data: { photoUrl: uploaded.data.url, submittedName: input.name } });
    const updated = await tx.tokoBawahShipment.updateMany({ where: { id: { in: ids }, invoiceId: null }, data: { invoiceId: created.id } });
    if (updated.count !== ids.length) throw new TokoBawahError("Sebagian surat jalan sudah masuk invoice. Muat ulang halaman.", 409);
    return created;
  });

  await checkInvoicePhoto(invoice.id, { mimeType: input.photo.type || "image/jpeg", data: bytes.toString("base64") });
  return invoice;
}

/** AI membaca invoice tulisan lalu membandingkan total per barang dengan surat jalan yang dipilih. */
export async function checkInvoicePhoto(invoiceId: string, image: { mimeType: string; data: string }) {
  const requests = await prisma.tokoBawahRequest.findMany({ where: { shipment: { invoiceId } } });
  const reading = await readSuratJalanPhoto(image).catch(() => ({ success: false as const }));
  if (!reading.success || !("data" in reading) || !reading.data.items.length) {
    await prisma.tokoBawahInvoice.update({ where: { id: invoiceId }, data: { aiStatus: "gagal_baca", aiNote: "Foto invoice tidak terbaca. Cocokkan manual dengan foto, lalu tandai sudah dicek." } });
    return;
  }
  const result = compareShipmentWithNota(
    requests.map((row) => ({ productRef: row.productRef, name: row.productName, unit: row.unit, supplied: num(row.suppliedQty) })),
    reading.data.items,
    nameSimilarity
  );
  await prisma.tokoBawahInvoice.update({
    where: { id: invoiceId },
    data: {
      aiStatus: result.match ? "cocok" : "beda",
      aiNote: result.match ? "Invoice sama dengan surat jalan." : result.problems.join("; "),
      aiItems: reading.data.items as unknown as Prisma.InputJsonValue,
      invoiceNumber: reading.data.notaNumber
    }
  });
}

/** Admin menandai invoice yang tidak cocok sudah dicek. */
export async function confirmInvoice(id: string, user: { name: string }) {
  const row = await prisma.tokoBawahInvoice.findUnique({ where: { id } });
  if (!row) throw new TokoBawahError("Invoice tidak ditemukan.", 404);
  return prisma.tokoBawahInvoice.update({ where: { id }, data: { aiStatus: "cocok", confirmedAt: new Date(), confirmedName: user.name } });
}

/** Admin menandai penjualan yang harus diubah manual (karena kurang kirim) sudah diubah. */
/** Owner membatalkan tanda oke surat jalan. Nota yang sudah ditandai diubah manual tetap begitu. */
export async function unconfirmShipment(id: string) {
  const row = await prisma.tokoBawahShipment.findUnique({ where: { id } });
  if (!row) throw new TokoBawahError("Surat jalan tidak ditemukan.", 404);
  return prisma.tokoBawahShipment.update({ where: { id }, data: { confirmedAt: null, confirmedName: null } });
}

export async function confirmShipment(id: string, user: { name: string }) {
  const row = await prisma.tokoBawahShipment.findUnique({ where: { id } });
  if (!row) throw new TokoBawahError("Surat jalan tidak ditemukan.", 404);
  await prisma.tokoBawahRequest.updateMany({ where: { shipmentId: id, invoiceAdjust: "manual" }, data: { invoiceAdjust: "manual_selesai" } });
  return prisma.tokoBawahShipment.update({ where: { id }, data: { confirmedAt: new Date(), confirmedName: user.name } });
}

/** Owner: tandai pesanan bukan untuk toko bawah. Hilang dari daftar; stok dan nota tidak diubah. */
export async function dismissRequests(ids: string[]) {
  const updated = await prisma.tokoBawahRequest.updateMany({ where: { id: { in: ids }, status: "menunggu" }, data: { status: "diabaikan" } });
  if (!updated.count) throw new TokoBawahError("Pesanan sudah dikirim atau sudah dihapus dari daftar.", 409);
  return updated.count;
}

export async function cancelRequest(id: string) {
  // "diabaikan" untuk pesanan dari nota: "batal" akan dihidupkan lagi setiap nota disimpan ulang.
  const row = await prisma.tokoBawahRequest.findUnique({ where: { id }, select: { salesRecordId: true } });
  const updated = await prisma.tokoBawahRequest.updateMany({ where: { id, status: "menunggu" }, data: { status: row?.salesRecordId ? "diabaikan" : "batal" } });
  if (!updated.count) throw new TokoBawahError("Pesanan sudah diisi atau dibatalkan.", 409);
}

const INVOICE_NEEDS_CHECK: Prisma.TokoBawahInvoiceWhereInput = { aiStatus: { in: ["beda", "gagal_baca"] } };

function mapRequest(r: Prisma.TokoBawahRequestGetPayload<object>) {
  return {
    id: r.id, salesRecordId: r.salesRecordId, purchaseRequestId: r.purchaseRequestId, receivedAt: r.receivedAt?.toISOString() ?? null, receivedName: r.receivedName,
    transactionNumber: r.transactionNumber, customerName: r.customerName,
    productRef: r.productRef, productName: r.productName, unit: r.unit,
    requestedQty: num(r.requestedQty), suppliedQty: num(r.suppliedQty), invoiceAdjust: r.invoiceAdjust, invoiceAdjustNote: r.invoiceAdjustNote
  };
}

function mapShipment(row: Prisma.TokoBawahShipmentGetPayload<{ include: { requests: true } }>) {
  return {
    id: row.id, photoUrl: row.photoUrl, submittedVia: row.submittedVia, submittedName: row.submittedName,
    confirmedName: row.confirmedName, confirmedAt: row.confirmedAt?.toISOString() ?? null, invoiceId: row.invoiceId, createdAt: row.createdAt.toISOString(),
    requests: row.requests.map(mapRequest)
  };
}

export type ShipmentRow = ReturnType<typeof mapShipment>;
const shipmentInclude = { requests: { orderBy: [{ customerName: "asc" as const }, { productRef: "asc" as const }] } };

/** Surat jalan yang belum masuk invoice, terbaru dulu. */
export async function listUninvoicedShipments(take = 200) {
  const rows = await prisma.tokoBawahShipment.findMany({ where: { invoiceId: null }, orderBy: { createdAt: "desc" }, take, include: shipmentInclude });
  return rows.map(mapShipment);
}

export type InvoiceRow = Awaited<ReturnType<typeof listInvoices>>[number];

export async function listInvoices(filter: "perlu_cek" | "semua" = "semua", take = 40) {
  const rows = await prisma.tokoBawahInvoice.findMany({
    where: filter === "perlu_cek" ? INVOICE_NEEDS_CHECK : {},
    orderBy: { createdAt: "desc" },
    take,
    include: { shipments: { orderBy: { createdAt: "asc" }, include: shipmentInclude } }
  });
  return rows.map((row) => ({
    id: row.id, photoUrl: row.photoUrl, aiStatus: row.aiStatus as InvoiceStatus, aiNote: row.aiNote, invoiceNumber: row.invoiceNumber,
    submittedName: row.submittedName, confirmedName: row.confirmedName, createdAt: row.createdAt.toISOString(),
    shipments: row.shipments.map(mapShipment)
  }));
}

/** Untuk peringatan Admin: pesanan belum dibuatkan surat jalan, dan hal yang perlu dicek. */
export async function countTokoBawahAttention() {
  const [open, invoices, manual] = await Promise.all([
    prisma.tokoBawahRequest.count({ where: { status: "menunggu" } }),
    prisma.tokoBawahInvoice.count({ where: INVOICE_NEEDS_CHECK }),
    prisma.tokoBawahShipment.count({ where: { requests: { some: { invoiceAdjust: "manual" } } } })
  ]);
  return { open, check: invoices + manual };
}

/** Status toko bawah untuk satu penjualan (dipakai di detail nota). */
/** Keadaan pesanan toko bawah per nota per barang (kode huruf kecil), untuk Riwayat Penjualan. */
export async function tokoBawahOrderStates(sales: Sale[], shortage: Record<string, Record<string, number>>): Promise<Record<string, Record<string, TokoBawahOrderState>>> {
  if (!sales.length) return {};
  const rows = await prisma.tokoBawahRequest.findMany({ where: { salesRecordId: { in: sales.map((sale) => sale.id) } }, select: { salesRecordId: true, productRef: true, status: true } });
  return Object.fromEntries(sales.map((sale) => [sale.id, orderStateForSale(sale, shortage[sale.id] ?? {}, rows.filter((row) => row.salesRecordId === sale.id))]));
}

/** Admin memesan barang stok kosong yang belum dicentang saat nota dibuat. Mengembalikan jumlah barang yang kini menunggu. */
export async function orderMissedItems(sale: Sale): Promise<number> {
  const shortage = await stockShortageForSales([sale]);
  const state = (await tokoBawahOrderStates([sale], shortage))[sale.id] ?? {};
  const missed = Object.keys(state).filter((key) => state[key] === "belum");
  if (!missed.length) throw new TokoBawahError("Tidak ada barang stok kosong yang perlu dipesan di nota ini.", 409);
  const items = await prisma.salesRecordItem.findMany({ where: { salesRecordId: sale.id }, select: { id: true, productRef: true } });
  await prisma.salesRecordItem.updateMany({ where: { id: { in: items.filter((item) => missed.includes(orderKey(item.productRef))).map((item) => item.id) } }, data: { fromTokoBawah: true } });
  await syncTokoBawahRequestsForSale(sale.id);
  const waiting = await prisma.tokoBawahRequest.findMany({ where: { salesRecordId: sale.id, status: "menunggu" }, select: { productRef: true } });
  const sent = waiting.filter((row) => missed.includes(orderKey(row.productRef))).length;
  if (sent < missed.length) throw new TokoBawahError("Sebagian barang belum masuk ke toko bawah. Coba tekan sekali lagi.", 500);
  return sent;
}

export async function tokoBawahStatusForSale(saleId: string) {
  const rows = await prisma.tokoBawahRequest.findMany({
    where: { salesRecordId: saleId, status: { notIn: ["batal", "diabaikan"] } },
    include: { shipment: { select: { invoice: { select: { aiStatus: true } } } } }
  });
  return rows.map((row) => ({
    productRef: row.productRef, productName: row.productName, unit: row.unit,
    requestedQty: num(row.requestedQty), suppliedQty: row.suppliedQty == null ? null : num(row.suppliedQty),
    status: row.status as "menunggu" | "dikirim",
    invoiceStatus: (row.shipment?.invoice?.aiStatus ?? null) as InvoiceStatus | null,
    invoiceAdjust: row.invoiceAdjust, invoiceAdjustNote: row.invoiceAdjustNote
  }));
}

export type HistoryStatus = "belum_invoice" | "perlu_cek" | "selesai";

/**
 * Riwayat surat jalan untuk Super Admin, per hari (WIB), dengan status:
 * belum diinvoice, invoice perlu dicek, atau selesai (invoice cocok / sudah dicek).
 * Nilai jual dihitung dari harga di nota penjualan × jumlah yang dikirim toko bawah.
 */
export async function listShipmentHistory(options: { from: Date; to: Date; status?: HistoryStatus }) {
  const statusWhere: Prisma.TokoBawahShipmentWhereInput =
    options.status === "belum_invoice" ? { invoiceId: null }
    : options.status === "selesai" ? { invoice: { aiStatus: "cocok" } }
    : options.status === "perlu_cek" ? { invoiceId: { not: null }, invoice: { aiStatus: { not: "cocok" } } }
    : {};
  const rows = await prisma.tokoBawahShipment.findMany({
    where: { createdAt: { gte: options.from, lt: options.to }, ...statusWhere },
    orderBy: { createdAt: "desc" },
    take: 500,
    include: { ...shipmentInclude, invoice: { select: { id: true, aiStatus: true, invoiceNumber: true, photoUrl: true, createdAt: true, confirmedName: true } } }
  });
  const saleIds = Array.from(new Set(rows.flatMap((row) => row.requests.flatMap((r) => (r.salesRecordId ? [r.salesRecordId] : [])))));
  const items = saleIds.length
    ? await prisma.salesRecordItem.findMany({ where: { salesRecordId: { in: saleIds } }, select: { salesRecordId: true, productRef: true, quantity: true, unitPrice: true, discount: true } })
    : [];
  const unitNet = new Map<string, number>();
  for (const item of items) {
    const quantity = num(item.quantity);
    const net = quantity > 0 ? (num(item.unitPrice) * quantity - num(item.discount)) / quantity : num(item.unitPrice);
    unitNet.set(`${item.salesRecordId}|${item.productRef}`, net);
  }
  return rows.map((row) => {
    const status: HistoryStatus = !row.invoice ? "belum_invoice" : row.invoice.aiStatus === "cocok" ? "selesai" : "perlu_cek";
    const requests = row.requests.map((r) => {
      const mapped = mapRequest(r);
      const price = unitNet.get(`${r.salesRecordId}|${r.productRef}`) ?? 0;
      return { ...mapped, value: Math.round(price * mapped.suppliedQty) };
    });
    return {
      ...mapShipment(row),
      requests,
      status,
      value: requests.reduce((sum, r) => sum + r.value, 0),
      invoice: row.invoice ? { ...row.invoice, createdAt: row.invoice.createdAt.toISOString(), aiStatus: row.invoice.aiStatus as InvoiceStatus } : null
    };
  });
}
export type HistoryRow = Awaited<ReturnType<typeof listShipmentHistory>>[number];

async function mainStoreLocation() {
  return (await prisma.inventoryLocation.findFirst({ where: { isActive: true, isDefault: true } }))
    ?? (await prisma.inventoryLocation.findFirst({ where: { isActive: true, type: "STORE" }, orderBy: { createdAt: "asc" } }));
}

async function nextPurchaseRequestNumber() {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date()).replace(/-/g, "");
  const prefix = `PR-${day}-`;
  const count = await prisma.tokoBawahPurchaseRequest.count({ where: { number: { startsWith: prefix } } });
  return `${prefix}${String(count + 1).padStart(3, "0")}`;
}

/**
 * Purchase Request: user memesan stok ke toko bawah tanpa penjualan.
 * Di daftar toko bawah tampil atas nama user pembuatnya, dengan nomor PR sebagai nomor nota.
 */
export async function createPurchaseRequest(input: { items: { sku: string; quantity: number }[]; note?: string }, user: { id: string; name: string }) {
  const merged = new Map<string, number>();
  for (const item of input.items) {
    const quantity = Math.round(Number(item.quantity) * 100) / 100;
    if (!item.sku.trim() || !(quantity > 0)) continue;
    merged.set(refKey(item.sku), Math.round(((merged.get(refKey(item.sku)) ?? 0) + quantity) * 100) / 100);
  }
  if (!merged.size) throw new TokoBawahError("Isi minimal satu barang dengan jumlah lebih dari 0.");
  const products = await prisma.inventoryProduct.findMany({
    where: { sku: { in: Array.from(merged.keys()), mode: "insensitive" }, isActive: true },
    select: { sku: true, name: true, unit: true }
  });
  const bySku = new Map(products.map((p) => [refKey(p.sku), p]));
  const missing = Array.from(merged.keys()).filter((sku) => !bySku.has(sku));
  if (missing.length) throw new TokoBawahError(`Barang tidak ada di Master Barang: ${missing.join(", ")}.`);

  let created: { id: string; number: string } | null = null;
  for (let attempt = 0; attempt < 3 && !created; attempt++) {
    try {
      created = await prisma.tokoBawahPurchaseRequest.create({
        data: {
          number: await nextPurchaseRequestNumber(), createdById: user.id, createdByName: user.name, note: input.note?.trim() || null,
          requests: {
            create: Array.from(merged.entries()).map(([sku, quantity]) => {
              const product = bySku.get(sku)!;
              return { customerName: user.name, productRef: product.sku, productName: product.name, unit: product.unit, saleQty: quantity, requestedQty: quantity };
            })
          }
        },
        select: { id: true, number: true }
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error;
    }
  }
  if (!created) throw new TokoBawahError("Nomor PR bentrok. Coba simpan lagi.", 409);
  await prisma.tokoBawahRequest.updateMany({ where: { purchaseRequestId: created.id }, data: { transactionNumber: created.number } });
  const ids = (await prisma.tokoBawahRequest.findMany({ where: { purchaseRequestId: created.id }, select: { id: true } })).map((row) => row.id);
  await notifyTokoBawah(ids).catch((error) => console.error("[toko-bawah] WA PR gagal:", error));
  return created;
}

/** PR terbaru beserta status tiap barang (untuk daftar PR di halaman Toko Bawah). */
export async function listPurchaseRequests(take = 30) {
  const rows = await prisma.tokoBawahPurchaseRequest.findMany({
    orderBy: { createdAt: "desc" }, take,
    include: { requests: { orderBy: { productRef: "asc" } } }
  });
  return rows.map((row) => ({
    id: row.id, number: row.number, createdByName: row.createdByName, note: row.note, createdAt: row.createdAt.toISOString(),
    items: row.requests.map((r) => ({
      id: r.id, productRef: r.productRef, productName: r.productName, unit: r.unit, status: r.status,
      requestedQty: num(r.requestedQty), suppliedQty: r.suppliedQty == null ? null : num(r.suppliedQty),
      receivedAt: r.receivedAt?.toISOString() ?? null
    }))
  }));
}
export type PurchaseRequestRow = Awaited<ReturnType<typeof listPurchaseRequests>>[number];

/**
 * Owner menerima barang PR dari satu surat jalan: jumlah yang dikirim masuk ke stok toko utama.
 * Aman diulang: stok masuk memakai idempotencyKey per surat jalan.
 */
export async function receivePurchaseRequestItems(shipmentId: string, user: { id: string; name: string }) {
  const rows = await prisma.tokoBawahRequest.findMany({ where: { shipmentId, purchaseRequestId: { not: null }, receivedAt: null } });
  if (!rows.length) throw new TokoBawahError("Barang PR di surat jalan ini sudah diterima.", 409);
  const lines = rows.filter((row) => num(row.suppliedQty) > 0);
  let reference: string | null = null;
  if (lines.length) {
    const location = await mainStoreLocation();
    if (!location) throw new TokoBawahError("Lokasi toko utama belum ada. Atur lokasi default di Inventory > Lokasi.", 409);
    const result = await createStockIn({
      locationId: location.id,
      idempotencyKey: `toko-bawah-terima:${shipmentId}`,
      notes: `Terima PR toko bawah (${Array.from(new Set(lines.map((row) => row.transactionNumber))).join(", ")})`,
      items: lines.map((row) => ({ sku: row.productRef, quantity: num(row.suppliedQty) }))
    } as Parameters<typeof createStockIn>[0], { id: user.id, name: user.name });
    reference = result.referenceNumber;
  }
  await prisma.tokoBawahRequest.updateMany({
    where: { id: { in: rows.map((row) => row.id) } },
    data: { receivedAt: new Date(), receivedName: user.name, stockInReference: reference }
  });
  return { received: lines.length, reference };
}
