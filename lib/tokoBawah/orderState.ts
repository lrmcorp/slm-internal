import type { Sale } from "@/lib/types/sales";

/** Keadaan pesanan ke toko bawah untuk satu barang stok kosong di nota. "belum" = Admin belum memilih memesannya. */
export type TokoBawahOrderState = "belum" | "menunggu" | "dikirim";

const RECENT_DAYS = 3;
/** Huruf kecil, sama dengan kunci stockShortageForSales dan tampilan Riwayat Penjualan. */
export const orderKey = (value: string) => value.trim().toLowerCase();

/**
 * Barang nota dengan pesanan toko bawahnya. Yang ditandai "belum" hanya barang yang seluruh jumlahnya tanpa stok
 * (stok 0 saat dijual), di nota MKR 3 hari terakhir. Yang dibatalkan Admin atau diabaikan Owner tidak ditandai lagi.
 */
export function orderStateForSale(
  sale: Pick<Sale, "items" | "source" | "isPreOrder" | "approvalStatus" | "createdAt">,
  shortage: Record<string, number>,
  requests: { productRef: string; status: string }[],
  now = new Date()
): Record<string, TokoBawahOrderState> {
  const result: Record<string, TokoBawahOrderState> = {};
  const statusByRef = new Map(requests.map((row) => [orderKey(row.productRef), row.status]));
  const lines = new Map<string, { quantity: number; chosen: boolean }>();
  for (const item of sale.items) {
    const key = orderKey(item.productRef);
    const line = lines.get(key) ?? { quantity: 0, chosen: false };
    lines.set(key, { quantity: line.quantity + Number(item.quantity), chosen: line.chosen || item.fromTokoBawah === true });
  }
  const orderable = sale.source !== "MJ" && !sale.isPreOrder && sale.approvalStatus !== "cancelled" && sale.approvalStatus !== "rejected"
    && Boolean(sale.createdAt) && now.getTime() - new Date(sale.createdAt ?? 0).getTime() < RECENT_DAYS * 24 * 60 * 60 * 1000;
  lines.forEach((line, key) => {
    const status = statusByRef.get(key);
    if (status === "menunggu" || status === "dikirim") { result[key] = status; return; }
    if (status === "diabaikan" || (status === "batal" && line.chosen)) return;
    if (orderable && line.quantity > 0 && (shortage[key] ?? 0) >= line.quantity - 0.005) result[key] = "belum";
  });
  return result;
}
