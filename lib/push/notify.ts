import "server-only";
import { prisma } from "@/lib/db/prisma";
import { PUSH_AUDIENCE, pushConfig } from "./config";
import { sendPushToRoles, sendPushToUser } from "./send";
import { jakartaDateKey } from "@/lib/date/jakarta";

function addDaysKey(key: string, days: number) {
  const date = new Date(`${key}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function rupiah(value: number) {
  return `Rp${Math.round(value).toLocaleString("id-ID")}`;
}

function qty(value: number) {
  return value.toLocaleString("id-ID", { maximumFractionDigits: 2 });
}

/**
 * Notifikasi "Transaksi Baru" setiap ada baris baru di Riwayat Penjualan (draft, menunggu persetujuan,
 * atau disetujui; juga nota dari MJ). Dipanggil sekali saat nota dibuat; tidak pernah melempar error.
 */
export async function notifyNewSale(saleId: string) {
  if (!pushConfig().enabled) return;
  try {
    const sale = await prisma.salesRecord.findUnique({
      where: { id: saleId },
      select: { id: true, isTestTransaction: true, total: true, customerName: true, customerLocation: true, transactionDateKey: true, saleDate: true, approvalStatus: true },
    });
    // Draft (termasuk simpan otomatis) belum transaksi; notifikasi dikirim saat draft difinalkan.
    if (!sale || sale.isTestTransaction || sale.approvalStatus === "draft") return;
    // Nota bertanggal lain (input susulan, impor data lama, atau tanggal ke depan) tidak dikabarkan.
    if ((sale.transactionDateKey ?? jakartaDateKey(sale.saleDate)) !== jakartaDateKey()) return;
    const location = sale.customerLocation?.trim();
    await sendPushToRoles(PUSH_AUDIENCE.newSale, {
      title: "Transaksi Baru",
      body: `${rupiah(Number(sale.total) || 0)} dari ${sale.customerName}${location ? ` - ${location}` : ""}`,
      url: `/penjualan/${sale.id}`,
      tag: `sale-${sale.id}`,
    });
  } catch (error) {
    console.error("[push] notifikasi penjualan gagal:", error instanceof Error ? error.message : error);
  }
}

/** Batas stok minimum, sama dengan daftar stok: isi 1 koli bila ada, selain itu stok minimum. */
export function lowStockThreshold(product: { unitsPerKoli: number | null; minimumStock: number }) {
  if (product.unitsPerKoli && product.unitsPerKoli > 0) return product.unitsPerKoli;
  return product.minimumStock > 0 ? product.minimumStock : null;
}

/** Hanya saat stok baru turun melewati batas, bukan setiap pergerakan selama stok sudah di bawah batas. */
export function crossedLowStock(totalAfter: number, netDelta: number, threshold: number | null) {
  if (threshold == null || netDelta >= 0) return false;
  const before = totalAfter - netDelta;
  return before > threshold && totalAfter <= threshold;
}

/** Dipanggil setelah transaksi stok tersimpan, dengan perubahan bersih per barang di transaksi itu. */
export async function notifyLowStockCrossings(netDeltaByProduct: Map<string, number>) {
  if (!pushConfig().enabled || netDeltaByProduct.size === 0) return;
  try {
    const ids = Array.from(netDeltaByProduct.entries()).filter(([, delta]) => delta < 0).map(([id]) => id);
    if (ids.length === 0) return;
    const [products, totals] = await Promise.all([
      prisma.inventoryProduct.findMany({ where: { id: { in: ids }, isActive: true }, select: { id: true, sku: true, name: true, unit: true, unitsPerKoli: true, minimumStock: true } }),
      prisma.inventoryBalance.groupBy({ by: ["productId"], where: { productId: { in: ids } }, _sum: { quantity: true } }),
    ]);
    const totalById = new Map(totals.map((row) => [row.productId, Number(row._sum.quantity ?? 0)]));
    for (const product of products) {
      const threshold = lowStockThreshold({ unitsPerKoli: product.unitsPerKoli == null ? null : Number(product.unitsPerKoli), minimumStock: Number(product.minimumStock) });
      const after = totalById.get(product.id) ?? 0;
      if (!crossedLowStock(after, netDeltaByProduct.get(product.id) ?? 0, threshold)) continue;
      const unit = product.unit || "Pcs";
      await sendPushToRoles(PUSH_AUDIENCE.lowStock, {
        title: `Stok minimum: ${product.name || product.sku}`,
        body: `Sisa ${qty(after)} ${unit} (batas ${qty(threshold ?? 0)} ${unit}) · ${product.sku}`,
        url: `/inventory?keyword=${encodeURIComponent(product.sku)}`,
        tag: `stock-${product.id}`,
      });
    }
  } catch (error) {
    console.error("[push] notifikasi stok gagal:", error instanceof Error ? error.message : error);
  }
}

function tanggal(key: string) {
  const [y, m, d] = key.split("-");
  return `${d}/${m}/${y}`;
}

/** Isi notifikasi satu nota tempo: "Rp<sisa> atas nama <customer>, jatuh tempo <dd/mm/yyyy>". */
export function tempoDueMessage(row: { id: string; remainingAmount: number; customerName: string; dueKey: string }) {
  return {
    title: "Jatuh Tempo",
    body: `${rupiah(row.remainingAmount)} atas nama ${row.customerName}, jatuh tempo ${tanggal(row.dueKey)}`,
    url: `/tempo/${row.id}`,
    tag: `tempo-${row.id}`,
  };
}

/** Satu notifikasi per nota per pagi, paling lama dulu; cakupan sama dengan menu Tempo (lewat tempo dan <= 3 hari). */
const MAX_TEMPO_NOTIFICATIONS = 20;

export async function notifyTempoDue(today: string = jakartaDateKey()): Promise<{ sent: number }> {
  if (!pushConfig().enabled) return { sent: 0 };
  try {
    const limit = addDaysKey(today, 3);
    const rows = await prisma.tempoReceivable.findMany({
      where: { status: { in: ["open", "overdue", "partial_paid"] }, remainingAmount: { gt: 0 }, dueDate: { lte: new Date(`${addDaysKey(today, 4)}T23:59:59.999Z`) } },
      select: { id: true, customerName: true, remainingAmount: true, dueDate: true },
      orderBy: { dueDate: "asc" },
    });
    const due = rows.map((row) => ({ ...row, dueKey: jakartaDateKey(row.dueDate) })).filter((row) => row.dueKey <= limit).slice(0, MAX_TEMPO_NOTIFICATIONS);
    if (due.length === 0) return { sent: 0 };
    let sent = 0;
    for (const row of due) {
      const result = await sendPushToRoles(PUSH_AUDIENCE.tempoDue, tempoDueMessage({
        id: row.id,
        remainingAmount: Number(row.remainingAmount) || 0,
        customerName: row.customerName,
        dueKey: row.dueKey,
      }));
      sent += result.sent;
    }
    return { sent };
  } catch (error) {
    console.error("[push] notifikasi tempo gagal:", error instanceof Error ? error.message : error);
    return { sent: 0 };
  }
}

/** "DO Terbaru", isi: "<customer> - <n> item - <nama sales>". */
export function newDeliveryOrderMessage(input: { customerName: string; itemCount: number; salesName?: string | null }) {
  const parts = [input.customerName.trim() || "Customer", `${input.itemCount} item`];
  if (input.salesName?.trim()) parts.push(input.salesName.trim());
  return { title: "DO Terbaru", body: parts.join(" - ") };
}

/**
 * Notifikasi untuk Petugas DO saat DO baru dibuat. DO dibuat di dalam transaksi database, jadi baris DO
 * ditunggu sebentar sampai tersimpan. Hanya DO dari penjualan hari ini (impor data lama tidak dikabarkan).
 */
export async function notifyNewDeliveryOrder(deliveryOrderId: string) {
  if (!pushConfig().enabled) return;
  try {
    let row = null;
    for (let attempt = 0; attempt < 5 && !row; attempt++) {
      if (attempt) await new Promise((resolve) => setTimeout(resolve, 2000));
      row = await prisma.deliveryOrder.findUnique({
        where: { id: deliveryOrderId },
        select: {
          id: true,
          items: { select: { id: true } },
          salesRecord: { select: { customerName: true, createdByNameSnapshot: true, approvalStatus: true, isTestTransaction: true, transactionDateKey: true, saleDate: true } },
        },
      });
    }
    const sale = row?.salesRecord;
    if (!row || !sale || sale.isTestTransaction || sale.approvalStatus === "draft" || sale.approvalStatus === "cancelled") return;
    if ((sale.transactionDateKey ?? jakartaDateKey(sale.saleDate)) !== jakartaDateKey()) return;
    await sendPushToRoles(PUSH_AUDIENCE.newDeliveryOrder, {
      ...newDeliveryOrderMessage({ customerName: sale.customerName, itemCount: row.items.length, salesName: sale.createdByNameSnapshot }),
      url: `/delivery-orders/${row.id}`,
      tag: `do-${row.id}`,
    });
  } catch (error) {
    console.error("[push] notifikasi DO gagal:", error instanceof Error ? error.message : error);
  }
}

/** "Permintaan Barang", isi: "<no> - <n> item - <sales>". */
export function warehouseRequestMessage(input: { requestNumber: string; itemCount: number; requestedByName: string }) {
  return { title: "Permintaan Barang", body: `${input.requestNumber} - ${input.itemCount} item - ${input.requestedByName}` };
}

/** "Barang kurang: PB-..", isi: "Apel 3/5 Lusin, Jeruk 0/2 Lusin" (dikirim/diminta). */
export function warehouseShortageMessage(input: { requestNumber: string; lines: { name: string; unit: string; requested: number; fulfilled: number }[] }) {
  const shown = input.lines.slice(0, 4).map((l) => `${l.name} ${qty(l.fulfilled)}/${qty(l.requested)} ${l.unit}`);
  const more = input.lines.length > 4 ? `, +${input.lines.length - 4} barang lain` : "";
  return { title: `Barang kurang: ${input.requestNumber}`, body: `${shown.join(", ")}${more}` };
}

/** Kabari petugas Gudang ada permintaan barang baru. */
export async function notifyWarehouseRequest(requestId: string) {
  if (!pushConfig().enabled) return;
  try {
    const row = await prisma.warehouseRequest.findUnique({ where: { id: requestId }, select: { id: true, requestNumber: true, requestedByName: true, _count: { select: { items: true } } } });
    if (!row) return;
    await sendPushToRoles(PUSH_AUDIENCE.warehouseRequest, { ...warehouseRequestMessage({ requestNumber: row.requestNumber, itemCount: row._count.items, requestedByName: row.requestedByName }), url: "/gudang", tag: `pb-${row.id}` });
  } catch (error) {
    console.error("[push] notifikasi permintaan barang gagal:", error instanceof Error ? error.message : error);
  }
}

/** Gudang mengirim kurang dari permintaan: kabari sales pembuatnya dan Super Admin. */
export async function notifyWarehouseShortage(requestId: string) {
  if (!pushConfig().enabled) return;
  try {
    const row = await prisma.warehouseRequest.findUnique({ where: { id: requestId }, include: { items: { orderBy: { sortOrder: "asc" } } } });
    if (!row) return;
    const lines = row.items
      .map((i) => ({ name: i.name, unit: i.unit, requested: Number(i.requestedQty), fulfilled: Number(i.fulfilledQty ?? 0) }))
      .filter((l) => l.fulfilled < l.requested);
    if (!lines.length) return;
    const message = warehouseShortageMessage({ requestNumber: row.requestNumber, lines });
    await Promise.all([
      sendPushToUser(row.requestedByUserId, { ...message, url: "/gudang/permintaan", tag: `pb-short-${row.id}` }),
      sendPushToRoles(PUSH_AUDIENCE.warehouseShortage, { ...message, url: "/gudang/laporan", tag: `pb-short-${row.id}` }),
    ]);
  } catch (error) {
    console.error("[push] notifikasi selisih gudang gagal:", error instanceof Error ? error.message : error);
  }
}

/** Laporan harian CCTV dan wajah baru yang menunggu nama. Tidak pernah melempar error. */
export async function notifyCctvStaff(message: { title: string; body: string; tag: string }) {
  if (!pushConfig().enabled) return;
  try {
    await sendPushToRoles(PUSH_AUDIENCE.cctvAlert, { ...message, url: "/reports/cctv/staf" });
  } catch (error) {
    console.error("[push] laporan staf CCTV gagal:", error instanceof Error ? error.message : error);
  }
}

/** Kejadian CCTV yang perlu segera dilihat pemilik (area terlarang, anomali meja packing). Tidak pernah melempar error. */
export async function notifyCctvAlert(alert: { eventId?: string | null; title?: string | null; message?: string | null; cameraName?: string | null }) {
  if (!pushConfig().enabled) return;
  try {
    await sendPushToRoles(PUSH_AUDIENCE.cctvAlert, {
      title: alert.title?.trim() || `Peringatan CCTV${alert.cameraName ? ` (${alert.cameraName})` : ""}`,
      body: alert.message?.trim() || "Ada kejadian di CCTV yang perlu diperiksa.",
      url: "/cctv-monitoring",
      // Pengiriman ulang dari CCTV (retry) memakai event_id yang sama, jadi tidak menumpuk di HP.
      tag: `cctv-${alert.eventId || Date.now()}`,
    });
  } catch (error) {
    console.error("[push] notifikasi CCTV gagal:", error instanceof Error ? error.message : error);
  }
}

/** "Barang baru menunggu persetujuan", isi: "<kode> - <nama> (dari penjualan <sales>)". Tidak pernah melempar error. */
export async function notifyProductApprovalRequest(input: { productId: string; sku: string; name: string; requestedByName: string }) {
  if (!pushConfig().enabled) return;
  try {
    await sendPushToRoles(PUSH_AUDIENCE.productApproval, {
      title: "Barang baru menunggu persetujuan",
      body: `${input.sku} - ${input.name} (dari penjualan ${input.requestedByName})`,
      url: "/inventory/produk#persetujuan-barang",
      tag: `product-approval-${input.productId}`,
    });
  } catch (error) {
    console.error("[push] notifikasi barang baru gagal:", error instanceof Error ? error.message : error);
  }
}

/** Laporan DO belum terproses (pukul 12.30 dan 15.00 WIB, Senin-Sabtu) ke Owner. */
export async function notifyDeliveryOrderBacklog(now = new Date()) {
  const { deliveryOrderBacklog, backlogMessage, announcementText } = await import("@/lib/deliveryOrders/backlogReport");
  const report = await deliveryOrderBacklog();
  const speech = announcementText(report);
  const { backlogSpeakerChannels } = await import("@/lib/cctv/speakers");
  const announced = speech ? await announceOnCctv(speech, backlogSpeakerChannels(), "do-backlog") : "tidak ada pesanan tertunda";
  const slot = new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" }).format(now);
  const message = backlogMessage(report, slot, now);
  const result = pushConfig().enabled
    ? await sendPushToRoles(PUSH_AUDIENCE.deliveryOrderBacklog, { ...message, url: "/delivery-orders?status=belum_selesai", tag: "do-backlog" })
    : null;
  return { total: report.total, notPacked: report.notPacked.length, notShipped: report.notShipped.length, partial: report.partial.length, sent: result?.sent ?? 0, message, speech, announced };
}

/**
 * Konfirmasi ke Owner setelah speaker CCTV selesai memutar pengumuman (server CCTV melapor balik).
 * Tidak pernah melempar error; mengembalikan jumlah perangkat yang menerima.
 */
export async function notifyAnnouncementResult(result: import("@/lib/cctv/announcementResult").AnnouncementResult, now = new Date()): Promise<number> {
  if (!pushConfig().enabled) return 0;
  try {
    const { announcementResultMessage } = await import("@/lib/cctv/announcementResult");
    const { listSpeakers } = await import("@/lib/cctv/speakers");
    const speakers = await listSpeakers().catch(() => []);
    const slot = new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" }).format(now);
    const message = announcementResultMessage(result, speakers, slot);
    const sent = await sendPushToRoles(PUSH_AUDIENCE.deliveryOrderBacklog, { ...message, url: "/delivery-orders?status=belum_selesai", tag: `cctv-announce-${result.report}` });
    return sent.sent;
  } catch {
    return 0;
  }
}

/**
 * Umumkan lewat speaker CCTV (server CCTV memutar Google TTS di kanal yang diminta, bawaan CCTV_ANNOUNCE_CHANNEL atau 12).
 * Tidak pernah melempar error; hasilnya dicatat di jawaban job.
 */
export async function announceOnCctv(text: string, channels?: number[], report?: string): Promise<string> {
  const { CCTV_BASE_URL, CCTV_TOKEN } = await import("@/lib/cctv/client");
  const base = CCTV_BASE_URL.replace(/\/+$/, "");
  if (!base || !CCTV_TOKEN) return "CCTV belum dikonfigurasi";
  const fallback = Number(process.env.CCTV_ANNOUNCE_CHANNEL || 12);
  const picked = (channels ?? []).filter((channel) => Number.isInteger(channel) && channel > 0 && channel <= 64);
  const target = picked.length ? picked : [Number.isInteger(fallback) && fallback > 0 ? fallback : 12];
  try {
    const response = await fetch(`${base}/api/v1/slm/announce`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: `Bearer ${CCTV_TOKEN}`, "X-SLM-Token": CCTV_TOKEN },
      body: JSON.stringify({ text, channel: target[0], channels: target, ...(report ? { report } : {}) }),
      signal: AbortSignal.timeout(15000),
    });
    if (response.ok) return "diantrekan di speaker CCTV";
    const body = await response.json().catch(() => null) as { message?: string } | null;
    return `CCTV menolak (HTTP ${response.status}${body?.message ? `: ${body.message}` : ""})`;
  } catch (error) {
    return `CCTV tidak terjangkau: ${error instanceof Error ? error.message : String(error)}`;
  }
}

/** "Sudah dibayar", isi: "<no nota> - <customer> - transfer terverifikasi". Tanpa nominal. */
export function paymentVerifiedMessage(input: { transactionNumber?: string | null; customerName: string }) {
  const parts = [input.transactionNumber?.trim(), input.customerName.trim() || "Customer"].filter(Boolean);
  return { title: "Sudah dibayar", body: `${parts.join(" - ")} - transfer terverifikasi` };
}

/** Tim packing: "Siap dikirim", isi: "<no nota> - <customer> - dikonfirmasi Admin". Tanpa nominal. */
export function readyToShipMessage(input: { transactionNumber?: string | null; customerName: string }) {
  const parts = [input.transactionNumber?.trim(), input.customerName.trim() || "Customer"].filter(Boolean);
  return { title: "Siap dikirim", body: `${parts.join(" - ")} - sudah dibayar, dikonfirmasi Admin` };
}

/** Admin mengonfirmasi pembayaran: kabari tim packing. Tidak pernah melempar error. */
export async function notifyReadyToShip(saleIds: string[]) {
  if (!pushConfig().enabled || !saleIds.length) return;
  try {
    const sales = await prisma.salesRecord.findMany({
      where: { id: { in: saleIds }, isTestTransaction: false, approvalStatus: { not: "cancelled" } },
      select: { id: true, transactionNumber: true, customerName: true },
    });
    for (const sale of sales) {
      await sendPushToRoles(PUSH_AUDIENCE.readyToShip, { ...readyToShipMessage(sale), url: "/delivery-orders/siap-dikirim", tag: `kirim-${sale.id}` });
    }
  } catch (error) {
    console.error("[push] notifikasi siap dikirim gagal:", error instanceof Error ? error.message : error);
  }
}

/** Admin mengunggah bukti bayar: kabari Owner untuk disetujui. Tidak pernah melempar error. */
export async function notifyPaymentProofUploaded(saleIds: string[]) {
  if (!pushConfig().enabled || !saleIds.length) return;
  try {
    const sales = await prisma.salesRecord.findMany({ where: { id: { in: saleIds } }, select: { id: true, customerName: true } });
    const name = sales[0]?.customerName ?? "customer";
    await sendPushToRoles(PUSH_AUDIENCE.paymentProof, {
      title: "Bukti bayar perlu dicek",
      body: `${name}${sales.length > 1 ? ` (${sales.length} nota)` : ""} - Admin mengunggah bukti bayar`,
      url: "/pembayaran?tab=belum",
      tag: `bukti-${saleIds[0]}`,
    });
  } catch (error) {
    console.error("[push] notifikasi bukti bayar gagal:", error instanceof Error ? error.message : error);
  }
}

/** Transfer nota sudah masuk: kabari Admin untuk dikonfirmasi. Tidak pernah melempar error. */
export async function notifyPaymentVerified(saleId: string) {
  if (!pushConfig().enabled) return;
  try {
    const sale = await prisma.salesRecord.findUnique({
      where: { id: saleId },
      select: { transactionNumber: true, customerName: true, isTestTransaction: true, approvalStatus: true },
    });
    if (!sale || sale.isTestTransaction || sale.approvalStatus === "cancelled") return;
    await sendPushToRoles(PUSH_AUDIENCE.paymentVerified, { ...paymentVerifiedMessage(sale), url: "/pembayaran", tag: `bayar-${saleId}` });
  } catch (error) {
    console.error("[push] notifikasi uang masuk gagal:", error instanceof Error ? error.message : error);
  }
}
