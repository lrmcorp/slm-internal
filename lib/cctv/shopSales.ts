import "server-only";

import type { SaleMoment } from "@/lib/cctv/shopMoments";
import { prisma } from "@/lib/db/prisma";
import { parsePaymentSplits, salePaymentParts } from "@/lib/sales/payments";
import { shiftDate, type SalesDigest } from "@/lib/cctv/peopleFormat";
import { parseProductRef } from "@/lib/reports/productReports";

/** Nota SLM yang sah pada rentang tanggal WIB. */
function validSales(from: string, to: string) {
  const range = { gte: new Date(`${from}T00:00:00+07:00`), lt: new Date(`${shiftDate(to, 1)}T00:00:00+07:00`) };
  return {
    source: "SLM",
    isTestTransaction: false,
    approvalStatus: { notIn: ["draft", "cancelled", "rejected"] },
    OR: [{ transactionAt: range }, { transactionAt: null, createdAt: range }],
  };
}

/** Jumlah nota dan barang yang paling sering muncul di nota, untuk laporan CCTV. */
export async function salesDigest(from: string, to: string): Promise<SalesDigest> {
  const rows = await prisma.salesRecord.findMany({
    where: validSales(from, to),
    select: { items: { select: { productRef: true, quantity: true, unitSnapshot: true } } },
  });
  const products = new Map<string, { name: string; unit: string; notes: number; quantity: number }>();
  for (const { items } of rows) {
    const counted = new Set<string>();
    for (const item of items) {
      const unit = item.unitSnapshot || "Pcs";
      const key = `${item.productRef.trim()}|${unit}`;
      const product = products.get(key) ?? { name: parseProductRef(item.productRef).name, unit, notes: 0, quantity: 0 };
      product.quantity += Number(item.quantity);
      if (!counted.has(key)) product.notes += 1;
      counted.add(key);
      products.set(key, product);
    }
  }
  return { notes: rows.length, products: Array.from(products.values()).sort((a, b) => b.notes - a.notes || b.quantity - a.quantity).slice(0, 10) };
}

/** Nota yang sah, untuk dibandingkan dengan keramaian di kamera. */
export async function salesForShopMoments(from: string, to: string): Promise<SaleMoment[]> {
  const rows = await prisma.salesRecord.findMany({
    where: validSales(from, to),
    select: { transactionAt: true, createdAt: true, total: true, paymentMethod: true, paymentSplits: true },
  });
  return rows.map((row) => {
    const total = Number(row.total);
    const parts = salePaymentParts({ paymentMethod: row.paymentMethod as never, total, paymentSplits: parsePaymentSplits(row.paymentSplits) });
    return {
      at: (row.transactionAt ?? row.createdAt).getTime(),
      total,
      cash: parts.filter((part) => part.method === "Cash").reduce((sum, part) => sum + Number(part.amount), 0),
    };
  });
}
