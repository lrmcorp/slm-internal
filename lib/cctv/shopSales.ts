import "server-only";

import type { SaleMoment } from "@/lib/cctv/shopMoments";
import { prisma } from "@/lib/db/prisma";
import { parsePaymentSplits, salePaymentParts } from "@/lib/sales/payments";
import { shiftDate } from "@/lib/cctv/peopleFormat";

/** Nota SLM yang sah pada rentang tanggal WIB, untuk dibandingkan dengan keramaian di kamera. */
export async function salesForShopMoments(from: string, to: string): Promise<SaleMoment[]> {
  const range = { gte: new Date(`${from}T00:00:00+07:00`), lt: new Date(`${shiftDate(to, 1)}T00:00:00+07:00`) };
  const rows = await prisma.salesRecord.findMany({
    where: {
      source: "SLM",
      isTestTransaction: false,
      approvalStatus: { notIn: ["draft", "cancelled", "rejected"] },
      OR: [{ transactionAt: range }, { transactionAt: null, createdAt: range }],
    },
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
