import type { SuratJalanItem } from "@/lib/suratJalan/extract";

export type CandidateSale = {
  id: string;
  transactionNumber: string | null;
  customerName: string;
  saleDate: string; // YYYY-MM-DD
  items: { code: string; name: string | null; quantity: number; unit: string | null }[];
};

export type MatchResult = { saleId: string; score: number; note: string } | null;

const STOP = new Set(["dan", "isi", "warna", "uk", "ukuran", "no", "pcs", "lsn", "lusin", "pak", "gross", "koli"]);

function tokens(value: string): string[] {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter((t) => t.length >= 2 && !STOP.has(t));
}

/** Kemiripan nama barang 0..1 (token yang sama, toleran singkatan awalan). */
export function nameSimilarity(a: string, b: string): number {
  const ta = tokens(a);
  const tb = tokens(b);
  if (!ta.length || !tb.length) return 0;
  const hit = ta.filter((x) => tb.some((y) => x === y || (x.length >= 3 && y.startsWith(x)) || (y.length >= 3 && x.startsWith(y)))).length;
  return hit / Math.max(ta.length, Math.min(tb.length, ta.length + 1));
}

function dayDiff(a: string, b: string) {
  return Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;
}

/** Skor satu penjualan: rata-rata kecocokan tiap barang surat jalan (nama × jumlah), dikurangi jarak tanggal. */
export function scoreSale(items: SuratJalanItem[], sale: CandidateSale, refDate: string): number {
  if (!items.length || !sale.items.length) return 0;
  const used = new Set<number>();
  let sum = 0;
  for (const item of items) {
    let best = 0;
    let bestIdx = -1;
    sale.items.forEach((saleItem, idx) => {
      if (used.has(idx)) return;
      const sim = Math.max(nameSimilarity(item.name, saleItem.name ?? ""), nameSimilarity(item.name, saleItem.code));
      if (sim < 0.5) return;
      const qty = saleItem.quantity === item.quantity ? 1 : 0.6;
      const value = sim * qty;
      if (value > best) { best = value; bestIdx = idx; }
    });
    if (bestIdx >= 0) used.add(bestIdx);
    sum += best;
  }
  const itemScore = sum / items.length;
  const days = dayDiff(sale.saleDate, refDate);
  return Math.max(0, itemScore - Math.min(days, 3) * 0.05);
}

export const MATCH_THRESHOLD = 0.8;

/** Penjualan paling cocok. Penjualan yang sudah dipasangkan dengan surat jalan lain dilewati. */
export function findBestSale(items: SuratJalanItem[], candidates: CandidateSale[], refDate: string, taken: Set<string> = new Set()): MatchResult {
  let best: MatchResult = null;
  for (const sale of candidates) {
    if (taken.has(sale.id)) continue;
    const score = scoreSale(items, sale, refDate);
    if (score > 0 && (!best || score > best.score)) {
      best = { saleId: sale.id, score: Math.round(score * 100) / 100, note: score >= MATCH_THRESHOLD ? "Barang dan jumlah cocok." : "Mirip, tapi ada barang atau jumlah yang beda." };
    }
  }
  return best;
}
