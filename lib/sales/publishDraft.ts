import "server-only";
import { penjualanSchema } from "@/lib/validation/penjualanSchema";
import { getSalesRecord, updateSalesRecord } from "@/lib/sales/store";
import { jakartaDateTimeLocalValue } from "@/lib/date/jakarta";

export class PublishDraftError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

/**
 * Finalkan draft tanpa membuka form, dengan aturan yang sama seperti tombol Simpan di Input Penjualan:
 * jam transaksi jadi sekarang, isi nota tidak diubah. Dipakai dari menu Sudah Dibayar.
 */
export async function publishDraftSale(id: string) {
  const sale = await getSalesRecord(id);
  if (!sale) throw new PublishDraftError("Nota tidak ditemukan.", 404);
  if (sale.approvalStatus !== "draft") return { id, alreadyFinal: true };
  const now = jakartaDateTimeLocalValue();
  const draftDelivery = sale.deliveryAt ? jakartaDateTimeLocalValue(sale.deliveryAt) : undefined;
  const deliveryAt = sale.shippingMethod === "di Tempat" || !draftDelivery || draftDelivery < now ? now : draftDelivery;
  const parsed = penjualanSchema.safeParse({
    isDraft: false,
    saleDate: now.slice(0, 10),
    transactionAt: now,
    deliveryAt,
    tipeId: sale.tipeId,
    tipeCodeSnapshot: sale.tipeCodeSnapshot,
    tipeNameSnapshot: sale.tipeNameSnapshot,
    rekeningId: sale.rekeningId || "",
    rekeningNameSnapshot: sale.rekeningNameSnapshot || "",
    customerName: sale.customerName,
    customerPhone: sale.customerPhone || "",
    customerLocation: sale.customerLocation || "Toko",
    shippingMethod: sale.shippingMethod,
    paymentMethod: sale.paymentMethod,
    splitCashAmount: sale.paymentMethod === "Split" ? sale.paymentSplits?.find((part) => part.method === "Cash")?.amount ?? 0 : undefined,
    dueDate: sale.dueDate,
    initialPaymentAmount: sale.initialPaymentAmount || 0,
    initialPaymentMethod: sale.initialPaymentMethod,
    initialPaymentRekeningId: sale.initialPaymentRekeningId || "",
    initialPaymentRekeningNameSnapshot: sale.initialPaymentRekeningNameSnapshot || "",
    initialPaymentNotes: sale.initialPaymentNotes,
    isPreOrder: sale.isPreOrder === true,
    dpProofUrl: sale.dpProofUrl || "",
    transferAccount: sale.transferAccount,
    notes: sale.notes,
    allowDuplicate: true,
    items: sale.items.map((item) => ({
      productRef: item.productRef,
      productId: item.productId,
      productInputMode: item.productInputMode || (item.manualProduct ? "manual" : "erp"),
      manualProduct: item.manualProduct,
      warehouseId: item.warehouseId || "",
      warehouseNameSnapshot: item.warehouseNameSnapshot || "",
      rackId: item.rackId,
      rackNameSnapshot: item.rackNameSnapshot,
      unitSnapshot: item.unitSnapshot || "Pcs",
      uomIdSnapshot: item.uomIdSnapshot,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      discount: item.discount || 0,
    })),
  });
  if (!parsed.success) {
    const first = parsed.error.issues[0]?.message;
    throw new PublishDraftError(`Draft belum lengkap${first ? `: ${first}` : ""}. Buka draft dan lengkapi dulu.`, 422);
  }
  await updateSalesRecord(id, parsed.data);
  void import("@/lib/tokoBawah/store").then(({ syncTokoBawahRequestsForSale }) => syncTokoBawahRequestsForSale(id)).catch(() => undefined);
  void import("@/lib/push/notify").then(({ notifyNewSale }) => notifyNewSale(id)).catch(() => undefined);
  return { id, alreadyFinal: false };
}
