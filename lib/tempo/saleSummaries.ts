import "server-only";
import { prisma } from "@/lib/db/prisma";

export type TempoSaleSummary = {
  transactionNumber: string | null;
  isPreOrder: boolean;
  /** Waktu nota dibuat (jam transaksi bila ada, kalau tidak tanggal penjualan). */
  createdAt: string;
  items: { code: string; name: string | null; quantity: number; unit: string | null; unitPrice: number; subtotal: number }[];
};

/** Tanggal nota dan daftar barang untuk tiap penjualan Tempo di satu halaman daftar. */
export async function listTempoSaleSummaries(salesIds: string[]): Promise<Map<string, TempoSaleSummary>> {
  const ids = Array.from(new Set(salesIds.filter(Boolean)));
  if (!ids.length || process.env.NEXT_PUBLIC_APP_MODE !== "production") return new Map();
  const sales = await prisma.salesRecord.findMany({
    where: { id: { in: ids } },
    select: {
      id: true, transactionNumber: true, saleDate: true, transactionAt: true, isPreOrder: true,
      items: { orderBy: { sortOrder: "asc" }, select: { productRef: true, quantity: true, unitPrice: true, discount: true, unitSnapshot: true } }
    }
  }).catch(() => []);
  const codes = Array.from(new Set(sales.flatMap((sale) => sale.items.map((item) => item.productRef)).filter(Boolean)));
  const products = codes.length
    ? await prisma.inventoryProduct.findMany({ where: { sku: { in: codes } }, select: { sku: true, name: true } }).catch(() => [])
    : [];
  const names = new Map(products.map((product) => [product.sku, product.name]));
  return new Map(sales.map((sale) => [sale.id, {
    transactionNumber: sale.transactionNumber,
    isPreOrder: sale.isPreOrder,
    createdAt: (sale.transactionAt ?? sale.saleDate).toISOString(),
    items: sale.items.map((item) => {
      const quantity = Number(item.quantity);
      const unitPrice = Number(item.unitPrice);
      return {
        code: item.productRef,
        name: names.get(item.productRef) ?? null,
        quantity,
        unit: item.unitSnapshot,
        unitPrice,
        subtotal: Math.max(0, quantity * unitPrice - Number(item.discount || 0))
      };
    })
  }]));
}
