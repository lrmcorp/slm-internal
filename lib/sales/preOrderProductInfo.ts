import "server-only";
import { prisma } from "@/lib/db/prisma";
import type { ProductKoliInfo } from "@/lib/sales/preOrderByProduct";

/** Isi per koli dari Master Barang untuk kode-kode barang PO. */
export async function loadKoliBySku(codes: string[]): Promise<Map<string, ProductKoliInfo>> {
  const skus = Array.from(new Set(codes.map((code) => code.trim()).filter(Boolean)));
  if (!skus.length) return new Map();
  const products = await prisma.inventoryProduct.findMany({
    where: { sku: { in: skus, mode: "insensitive" } },
    select: { sku: true, unit: true, unitsPerKoli: true }
  }).catch(() => []);
  return new Map(products.map((p) => [p.sku.trim().toUpperCase(), { unit: p.unit, unitsPerKoli: p.unitsPerKoli == null ? null : Number(p.unitsPerKoli) }]));
}
