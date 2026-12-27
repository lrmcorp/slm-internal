import "server-only";
import { prisma } from "@/lib/db/prisma";
import { can } from "@/lib/auth/roles";
import { getCurrentUser } from "@/lib/auth/session";
import { recordAudit } from "@/lib/audit/store";
import { cancelStockRelease, releaseSaleStock } from "@/lib/api/stockReleases";
import { createDeliveryOrderForSale } from "@/lib/deliveryOrders/store";
import { getSalesRecord } from "@/lib/sales/store";
import { jakartaDateKey } from "@/lib/date/jakarta";
import { payTempo } from "@/lib/tempo/store";

export class PreOrderSettleError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export function canSettlePreOrder(user: Parameters<typeof can>[0]) {
  return can(user, "penjualan.create") || can(user, "tempo.mark_paid");
}

/**
 * Pelunasan PO: sisa dibayar penuh dengan bukti bayar. Setelah itu stok dipotong (boleh minus, barang PO
 * memang belum ada stoknya) dan DO dibuat. Stok dipotong dulu; bila pencatatan pembayaran gagal,
 * potong stok dibatalkan supaya tidak setengah jalan.
 */
export async function settlePreOrder(saleId: string, input: { paymentMethod: "Cash" | "TF"; rekeningId: string; attachmentUrl: string; notes?: string }) {
  const user = await getCurrentUser();
  if (!canSettlePreOrder(user)) throw new PreOrderSettleError("Tidak punya akses melunasi PO.", 403);
  if (!input.attachmentUrl?.trim()) throw new PreOrderSettleError("Upload bukti bayar pelunasan.");
  if (!input.rekeningId?.trim()) throw new PreOrderSettleError("Pilih rekening penerima.");

  const sale = await getSalesRecord(saleId);
  if (!sale) throw new PreOrderSettleError("Penjualan tidak ditemukan.", 404);
  if (!sale.isPreOrder) throw new PreOrderSettleError("Penjualan ini bukan PO.");
  if (sale.approvalStatus !== "approved") throw new PreOrderSettleError("PO belum difinalkan atau sudah dibatalkan.");
  if (sale.stockReleaseStatus === "released" || sale.stockReleaseStatus === "already_released") throw new PreOrderSettleError("PO ini sudah dilunasi.", 409);

  const tempo = await prisma.tempoReceivable.findUnique({ where: { salesId: saleId } });
  if (!tempo) throw new PreOrderSettleError("Catatan sisa pembayaran PO tidak ditemukan.");
  const remaining = Number(tempo.remainingAmount);
  if (!(remaining > 0)) throw new PreOrderSettleError("Tidak ada sisa pembayaran PO.", 409);

  const erpReference = sale.erpReference || `SLM-${sale.id}`;
  const stock = await releaseSaleStock({
    saleId: sale.id,
    saleDate: sale.saleDate,
    erpReference,
    sourceNumber: erpReference,
    items: sale.items.map((item) => ({ ...item, allowNegativeStock: true }))
  });
  if (!stock.success) throw new PreOrderSettleError(stock.message || "Potong stok PO gagal.");

  try {
    await payTempo(tempo.id, {
      paymentDate: jakartaDateKey(),
      amountPaid: remaining,
      paymentMethod: input.paymentMethod,
      rekeningId: input.rekeningId,
      rekeningNameSnapshot: "",
      attachmentUrl: input.attachmentUrl,
      notes: input.notes?.trim() || "Pelunasan PO"
    }, { permissionChecked: true });
  } catch (error) {
    // Kembalikan stok hanya bila permintaan ini yang memotongnya dan PO memang belum lunas:
    // dua pelunasan bersamaan memakai rilis stok yang sama.
    const latest = await prisma.tempoReceivable.findUnique({ where: { id: tempo.id }, select: { remainingAmount: true } }).catch(() => null);
    if (stock.data.status !== "already_released" && latest && Number(latest.remainingAmount) > 0) {
      await cancelStockRelease({ reference: stock.data.releaseReference, reason: "Pelunasan PO gagal dicatat" }).catch(() => undefined);
    }
    throw new PreOrderSettleError(error instanceof Error ? error.message : "Pelunasan PO gagal dicatat.");
  }

  await prisma.salesRecord.update({
    where: { id: sale.id },
    data: {
      stockReleaseStatus: stock.data.status === "already_released" ? "already_released" : "released",
      stockReleaseReference: stock.data.releaseReference,
      stockReleasedAt: new Date()
    }
  });
  await createDeliveryOrderForSale(sale.id).catch((error) => console.error("[DO] Gagal membuat DO setelah pelunasan PO:", error));
  await recordAudit({
    entityType: "sales",
    entityId: sale.id,
    action: "update",
    beforeValue: { stockReleaseStatus: sale.stockReleaseStatus, remaining },
    afterValue: { stockReleaseStatus: "released", paid: remaining, attachmentUrl: input.attachmentUrl },
    reason: `PO dilunasi ${remaining} oleh ${user.name}; stok dipotong dan DO dibuat`
  }).catch(() => undefined);
  return { saleId: sale.id, paid: remaining };
}
