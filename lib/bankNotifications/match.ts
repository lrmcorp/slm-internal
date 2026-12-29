/** Pencocokan notifikasi uang masuk dengan nota. Murni (tanpa database) supaya mudah dites. */

export type SaleForMatch = {
  id: string;
  paymentMethod: string;
  total: number;
  initialPaymentAmount: number;
  initialPaymentMethod: string | null;
  paymentSplits: unknown;
  at: Date;
};

/** Customer biasanya transfer dulu lalu nota dibuat, atau sebaliknya: nota sampai 12 jam sebelum dan 2 jam sesudah notifikasi. */
export const MATCH_WINDOW_BEFORE_MS = 12 * 60 * 60 * 1000;
export const MATCH_WINDOW_AFTER_MS = 2 * 60 * 60 * 1000;

const isTransfer = (method: unknown) => /^(tf|transfer|qris)$/i.test(String(method ?? "").trim());

/** Nominal yang seharusnya masuk lewat transfer untuk nota ini, atau null kalau nota ini tidak dibayar transfer. */
export function expectedTransferAmount(sale: SaleForMatch): number | null {
  const method = sale.paymentMethod.trim().toUpperCase();
  if (method === "TF" || method === "TRANSFER" || method === "QRIS") return round(sale.total);
  if (method === "SPLIT" && Array.isArray(sale.paymentSplits)) {
    const sum = sale.paymentSplits.reduce((acc: number, part) => {
      const p = part as { method?: unknown; amount?: unknown };
      return isTransfer(p?.method) ? acc + Number(p?.amount ?? 0) : acc;
    }, 0);
    return sum > 0 ? round(sum) : null;
  }
  if (sale.initialPaymentAmount > 0 && isTransfer(sale.initialPaymentMethod)) return round(sale.initialPaymentAmount);
  return null;
}

export function matchCandidates(amount: number, postedAt: Date, sales: SaleForMatch[]): string[] {
  const from = postedAt.getTime() - MATCH_WINDOW_BEFORE_MS;
  const to = postedAt.getTime() + MATCH_WINDOW_AFTER_MS;
  return sales
    .filter((sale) => sale.at.getTime() >= from && sale.at.getTime() <= to && expectedTransferAmount(sale) === round(amount))
    .sort((a, b) => Math.abs(a.at.getTime() - postedAt.getTime()) - Math.abs(b.at.getTime() - postedAt.getTime()))
    .map((sale) => sale.id);
}

function round(value: number) {
  return Math.round(value * 100) / 100;
}
