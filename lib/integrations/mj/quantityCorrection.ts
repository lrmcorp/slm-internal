import "server-only";
import { Prisma } from "@prisma/client";
import type { Role } from "@/lib/auth/roles";
import { prisma } from "@/lib/db/prisma";
import { applySaleQuantityCorrection } from "@/lib/sales/quantityCorrection";

export type QuantityCorrectionInput = {
  reference: string;
  items: { sku: string; quantity: number }[];
  apply?: boolean;
  reason?: string;
};

type Actor = { id: string; name: string; role: Role };

const num = (value: Prisma.Decimal | number | null | undefined) => Number(value ?? 0);
const money = (value: number) => Math.round(value * 100) / 100;
const skuKey = (value: string) => value.trim().toUpperCase();

/**
 * Koreksi jumlah barang pada invoice MJ yang sudah tercatat di SLM, misalnya MJ mengirim jumlah lusin
 * untuk barang yang satuannya Gross. Harga satuan SLM tidak diubah. Tanpa `apply` hanya pratinjau.
 * Saat diterapkan: stok dilepas ulang sebagai revisi (X-REVn), jurnal penjualan dibalik lalu diposting ulang,
 * HPP dihitung ulang dari pergerakan stok yang baru, dan DO ikut jumlah baru.
 */
export async function correctMjInvoiceQuantities(input: QuantityCorrectionInput, actor: Actor) {
  const reference = input.reference.trim();
  const row = await prisma.salesRecord.findFirst({
    where: { source: "MJ", OR: [{ externalReference: reference }, { transactionNumber: reference }] },
    include: { items: { orderBy: { sortOrder: "asc" } } }
  });
  if (!row) throw new Error(`Invoice MJ ${reference} tidak ditemukan.`);
  if (row.approvalStatus !== "approved") throw new Error(`Invoice ${reference} berstatus ${row.approvalStatus}; hanya invoice aktif yang bisa dikoreksi.`);
  if (row.paymentMethod === "Tempo") throw new Error("Invoice Tempo belum didukung koreksi ini (piutang perlu ikut disesuaikan). Batalkan dari MJ lalu input ulang.");
  const posted = await prisma.salesReturn.count({ where: { salesRecordId: row.id, status: "POSTED" } });
  if (posted > 0) throw new Error("Invoice ini sudah punya retur yang diposting; koreksi jumlah tidak bisa dilakukan.");

  const changes = input.items.map((change) => {
    const lines = row.items.filter((item) => skuKey(item.productRef) === skuKey(change.sku));
    if (lines.length === 0) throw new Error(`Barang ${change.sku} tidak ada di invoice ${reference}.`);
    if (lines.length > 1) throw new Error(`Barang ${change.sku} muncul ${lines.length} baris di invoice; koreksi per baris belum didukung.`);
    if (!(change.quantity > 0)) throw new Error(`Jumlah baru ${change.sku} harus lebih dari 0.`);
    const line = lines[0];
    return { line, oldQty: num(line.quantity), newQty: money(change.quantity) };
  });

  const lineTotal = (qty: number, item: (typeof row.items)[number]) => money(qty * num(item.unitPrice) - num(item.discount));
  const newQtyById = new Map(changes.map((c) => [c.line.id, c.newQty]));
  const oldTotal = num(row.total);
  const newTotal = money(row.items.reduce((sum, item) => sum + lineTotal(newQtyById.get(item.id) ?? num(item.quantity), item), 0));

  const preview = {
    reference: row.externalReference ?? reference,
    customer: row.customerName,
    old_total: oldTotal,
    new_total: newTotal,
    lines: changes.map((c) => ({
      sku: c.line.productRef,
      unit_price: num(c.line.unitPrice),
      old_quantity: c.oldQty,
      new_quantity: c.newQty,
      old_subtotal: lineTotal(c.oldQty, c.line),
      new_subtotal: lineTotal(c.newQty, c.line)
    }))
  };
  if (!input.apply) return { applied: false, ...preview };

  const reason = (input.reason || "Koreksi jumlah barang invoice MJ").trim();
  const { stockReleaseReference } = await applySaleQuantityCorrection(row, changes, actor, {
    reason,
    newTotal,
    auditReason: `Koreksi jumlah invoice MJ ${row.transactionNumber ?? reference}: ${reason}`,
    history: { key: "quantity_corrections", entry: preview }
  });
  return { applied: true, stock_release_reference: stockReleaseReference, ...preview };
}
