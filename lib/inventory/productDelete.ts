import "server-only";
import { prisma } from "@/lib/db/prisma";
import { InventoryError } from "@/lib/inventory/errors";

export type ProductDeleteResult = { mode: "deleted" | "deactivated"; sku: string; name: string };

/**
 * Hapus barang dari Master Barang.
 * - Stok masih ada: ditolak, supaya nilai persediaan tidak hilang tanpa dokumen.
 * - Pernah dipakai (penjualan, retur, DO, dokumen stok, pergerakan): dinonaktifkan saja,
 *   jadi hilang dari Master Barang tetapi riwayatnya tetap utuh.
 * - Belum pernah dipakai: dihapus permanen.
 */
export async function deleteInventoryProduct(idOrSku: string): Promise<ProductDeleteResult> {
  const product = await prisma.inventoryProduct.findFirst({ where: { OR: [{ id: idOrSku }, { sku: idOrSku }] } });
  if (!product) throw new InventoryError("NOT_FOUND", "Barang tidak ditemukan.", 404);

  const onHand = await prisma.inventoryBalance.aggregate({ where: { productId: product.id }, _sum: { quantity: true } });
  const stock = Number(onHand._sum.quantity ?? 0);
  if (stock !== 0) {
    throw new InventoryError("INVALID_STATE", `Stok ${product.sku} masih ${stock}. Nolkan dulu lewat adjustment, baru hapus.`, 409);
  }

  const refs = [product.id, product.sku];
  const counts = await Promise.all([
    prisma.inventoryMovement.count({ where: { productId: product.id } }),
    prisma.inventoryCostLayer.count({ where: { productId: product.id } }),
    prisma.inventoryTransferItem.count({ where: { productId: product.id } }),
    prisma.inventoryOpnameItem.count({ where: { productId: product.id } }),
    prisma.inventoryAdjustmentItem.count({ where: { productId: product.id } }),
    prisma.warehouseRequestItem.count({ where: { productId: product.id } }),
    prisma.salesRecordItem.count({ where: { OR: [{ productId: product.id }, { productRef: { in: refs } }] } }),
    prisma.salesReturnItem.count({ where: { productRef: { in: refs } } }),
    prisma.deliveryOrderItem.count({ where: { productRef: { in: refs } } }),
    prisma.tokoBawahRequest.count({ where: { productRef: { in: refs } } }),
  ]);
  const used = counts.some((n) => n > 0);

  if (used) {
    await prisma.inventoryProduct.update({ where: { id: product.id }, data: { isActive: false } });
    return { mode: "deactivated", sku: product.sku, name: product.name };
  }

  await prisma.$transaction([
    prisma.inventoryBalance.deleteMany({ where: { productId: product.id } }),
    prisma.inventoryProduct.delete({ where: { id: product.id } }),
  ]);
  return { mode: "deleted", sku: product.sku, name: product.name };
}
