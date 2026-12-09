import "server-only";
import { prisma } from "@/lib/db/prisma";
import { listTempoSaleSummaries, type TempoSaleSummary } from "@/lib/tempo/saleSummaries";

export type PreOrderStatus = "menunggu" | "lunas";

export type PreOrderRow = {
  id: string;
  transactionNumber: string | null;
  customerName: string;
  customerPhone: string | null;
  createdAt: string;
  /** Deadline ambil barang / pelunasan (YYYY-MM-DD WIB). */
  dueDate: string | null;
  total: number;
  dp: number;
  remaining: number;
  status: PreOrderStatus;
  dpProofUrl: string | null;
  createdByName: string;
  summary?: TempoSaleSummary;
};

const dayKey = (value: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(value);

/** Daftar PO: yang menunggu pelunasan (deadline terdekat dulu), atau yang sudah lunas (terbaru dulu). */
export async function listPreOrders(status: PreOrderStatus | "semua" = "menunggu", take = 100): Promise<PreOrderRow[]> {
  const settled = { stockReleaseStatus: { in: ["released", "already_released"] } };
  const rows = await prisma.salesRecord.findMany({
    where: {
      isPreOrder: true,
      approvalStatus: "approved",
      ...(status === "menunggu" ? { NOT: settled } : status === "lunas" ? settled : {})
    },
    orderBy: status === "menunggu" ? [{ dueDate: "asc" }, { createdAt: "asc" }] : [{ stockReleasedAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
    take,
    select: {
      id: true, transactionNumber: true, customerName: true, customerPhone: true, createdAt: true, transactionAt: true,
      dueDate: true, total: true, initialPaymentAmount: true, dpProofUrl: true, stockReleaseStatus: true, createdByNameSnapshot: true
    }
  }).catch(() => []);
  const ids = rows.map((row) => row.id);
  const [tempos, summaries] = await Promise.all([
    ids.length ? prisma.tempoReceivable.findMany({ where: { salesId: { in: ids } }, select: { salesId: true, remainingAmount: true } }).catch(() => []) : Promise.resolve([]),
    listTempoSaleSummaries(ids)
  ]);
  const remainingBySale = new Map(tempos.map((tempo) => [tempo.salesId, Number(tempo.remainingAmount)]));
  return rows.map((row) => {
    const total = Number(row.total);
    const dp = Number(row.initialPaymentAmount || 0);
    const settledRow = row.stockReleaseStatus === "released" || row.stockReleaseStatus === "already_released";
    return {
      id: row.id,
      transactionNumber: row.transactionNumber,
      customerName: row.customerName,
      customerPhone: row.customerPhone,
      createdAt: (row.transactionAt ?? row.createdAt).toISOString(),
      dueDate: row.dueDate ? dayKey(row.dueDate) : null,
      total,
      dp,
      remaining: settledRow ? 0 : remainingBySale.get(row.id) ?? Math.max(0, total - dp),
      status: settledRow ? "lunas" : "menunggu",
      dpProofUrl: row.dpProofUrl,
      createdByName: row.createdByNameSnapshot,
      summary: summaries.get(row.id)
    };
  });
}

/** Sisa hari ke deadline (negatif = lewat). */
export function daysUntil(dueDate: string, now = new Date()): number {
  const today = Date.parse(`${dayKey(now)}T00:00:00Z`);
  return Math.round((Date.parse(`${dueDate}T00:00:00Z`) - today) / 86_400_000);
}
