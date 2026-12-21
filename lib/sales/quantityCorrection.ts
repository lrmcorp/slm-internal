import "server-only";
import { Prisma, type SalesRecord, type SalesRecordItem } from "@prisma/client";
import type { Role } from "@/lib/auth/roles";
import { prisma } from "@/lib/db/prisma";
import { reverseJournalEntry } from "@/lib/accounting/journalStore";
import { replaceSaleStockLocal } from "@/lib/inventory/service";
import { nextRevisionReference } from "@/lib/api/stockReleases";
import { postSalesCogsJournal, postSalesInvoiceJournal } from "@/lib/sales/postingHooks";
import { syncDeliveryOrderForSale } from "@/lib/deliveryOrders/store";

type Actor = { id: string; name: string; role: Role };
export type QuantityChange = { line: SalesRecordItem; oldQty: number; newQty: number };

const num = (value: Prisma.Decimal | number | null | undefined) => Number(value ?? 0);
const money = (value: number) => Math.round(value * 100) / 100;
const skuKey = (value: string) => value.trim().toUpperCase();

export const lineTotal = (qty: number, item: Pick<SalesRecordItem, "unitPrice" | "discount">) => money(qty * num(item.unitPrice) - num(item.discount));

/**
 * Mengubah jumlah barang pada penjualan yang sudah final. Harga satuan tidak diubah.
 * Stok dilepas ulang sebagai revisi (X-REVn), jurnal penjualan dibalik lalu diposting ulang,
 * HPP dihitung ulang, dan DO ikut jumlah baru. Baris dengan jumlah baru 0 dihapus.
 */
export async function applySaleQuantityCorrection(
  row: SalesRecord & { items: SalesRecordItem[] },
  changes: QuantityChange[],
  actor: Actor,
  options: { reason: string; newTotal: number; auditReason: string; history: { key: string; entry: Record<string, unknown> } }
) {
  const { reason, newTotal } = options;
  const oldTotal = num(row.total);

  // 1. Stok: lepas ulang seluruh rantai rilis dengan jumlah baru (satu transaksi; gagal berarti rilis lama utuh).
  let stockReleaseReference = row.stockReleaseReference;
  if (row.stockReleaseReference && row.stockReleaseStatus !== "reversed") {
    const base = row.stockReleaseReference.replace(/-REV\d+$/i, "");
    const chain = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(-REV\\d+)?$`, "i");
    const movements = (await prisma.inventoryMovement.findMany({
      where: { referenceType: { in: ["SALE", "SALE_REVERSAL"] }, referenceNumber: { startsWith: base } },
      include: { product: { select: { sku: true } } }
    })).filter((m) => m.referenceNumber && chain.test(m.referenceNumber));
    const net = new Map<string, { productId: string; locationId: string; sku: string; released: number }>();
    for (const m of movements) {
      const key = `${m.productId}:${m.locationId}`;
      const entry = net.get(key) ?? { productId: m.productId, locationId: m.locationId, sku: m.product.sku, released: 0 };
      entry.released -= num(m.quantity);
      net.set(key, entry);
    }
    // Perbandingan jumlah baru per SKU (satu SKU bisa lebih dari satu baris).
    const newQtyById = new Map(changes.map((c) => [c.line.id, c.newQty]));
    const totals = new Map<string, { oldQty: number; newQty: number }>();
    for (const item of row.items) {
      const key = skuKey(item.productRef);
      const entry = totals.get(key) ?? { oldQty: 0, newQty: 0 };
      entry.oldQty += num(item.quantity);
      entry.newQty += newQtyById.get(item.id) ?? num(item.quantity);
      totals.set(key, entry);
    }
    const ratioBySku = new Map(Array.from(totals.entries()).map(([key, t]) => [key, t.oldQty > 0 ? t.newQty / t.oldQty : 1]));
    const items = Array.from(net.values())
      .map((entry) => ({ ...entry, released: money(entry.released * (ratioBySku.get(skuKey(entry.sku)) ?? 1)) }))
      .filter((entry) => entry.released > 0)
      .map((entry) => ({ productId: entry.productId, warehouseId: entry.locationId, quantity: entry.released, allowNegative: true }));
    if (items.length > 0) {
      const latest = movements
        .filter((m) => m.referenceType === "SALE")
        .map((m) => m.referenceNumber as string)
        .sort((a, b) => Number(a.match(/-REV(\d+)$/i)?.[1] ?? 0) - Number(b.match(/-REV(\d+)$/i)?.[1] ?? 0))
        .pop() ?? row.stockReleaseReference;
      stockReleaseReference = nextRevisionReference(latest);
      await replaceSaleStockLocal({
        reference: stockReleaseReference,
        oldReference: row.stockReleaseReference,
        saleDate: row.saleDate.toISOString().slice(0, 10),
        sourceNumber: row.transactionNumber ?? undefined,
        items
      }, { id: actor.id, name: actor.name });
    }
  }

  // 2. Jurnal penjualan lama dibalik; kunci sumbernya dipindah supaya jurnal baru bisa diposting dengan total baru.
  if (row.journalEntryId) {
    // Kunci dipindah sebelum dibalik: jurnal pembalik memakai sourceId lama + "-REV", jadi koreksi kedua pada nota yang sama tidak bentrok.
    await prisma.journalEntry.update({ where: { id: row.journalEntryId }, data: { sourceId: `${row.id}:sebelum-koreksi-${Date.now()}` } });
    const journal = await prisma.journalEntry.findUnique({ where: { id: row.journalEntryId }, select: { status: true, reversedByJournalId: true } });
    if (journal && journal.status !== "REVERSED" && !journal.reversedByJournalId) {
      await reverseJournalEntry(row.journalEntryId, actor, reason);
    }
  }

  const metadata = row.integrationMetadata && typeof row.integrationMetadata === "object" ? row.integrationMetadata as Record<string, unknown> : {};
  const history = Array.isArray(metadata[options.history.key]) ? metadata[options.history.key] as unknown[] : [];
  await prisma.$transaction(async (tx) => {
    for (const c of changes) {
      if (c.newQty > 0) await tx.salesRecordItem.update({ where: { id: c.line.id }, data: { quantity: c.newQty } });
      else await tx.salesRecordItem.delete({ where: { id: c.line.id } });
    }
    await tx.salesRecord.update({
      where: { id: row.id },
      data: {
        total: newTotal,
        journalEntryId: null,
        stockReleaseReference,
        integrationMetadata: { ...metadata, [options.history.key]: [...history, { at: new Date().toISOString(), by: actor.name, reason, ...options.history.entry }] } as Prisma.InputJsonValue
      }
    });
    await tx.auditLog.create({
      data: {
        id: crypto.randomUUID(), entityType: "sales", entityId: row.id, action: "update",
        beforeValue: { total: oldTotal, lines: changes.map((c) => ({ sku: c.line.productRef, quantity: c.oldQty })) },
        afterValue: { total: newTotal, lines: changes.map((c) => ({ sku: c.line.productRef, quantity: c.newQty })) },
        userId: actor.id, userNameSnapshot: actor.name, userRoleSnapshot: actor.role,
        reason: options.auditReason
      }
    });
  });

  // 3. Posting ulang jurnal penjualan & HPP (HPP lama dibalik otomatis karena referensi stoknya berganti), lalu DO.
  await postSalesInvoiceJournal(row.id);
  await postSalesCogsJournal(row.id);
  await syncDeliveryOrderForSale(row.id).catch((error) => console.error("[DO] Gagal menyesuaikan DO setelah koreksi:", error));

  return { stockReleaseReference };
}
