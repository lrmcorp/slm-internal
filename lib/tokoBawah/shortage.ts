export type ShortageLine = { productRef: string; name: string; unit: string | null; quantity: number };
export type Shortage = { productRef: string; name: string; unit: string | null; saleQty: number; shortage: number };

const round = (value: number) => Math.round(value * 100) / 100;
export const refKey = (value: string) => value.trim().toUpperCase();

/**
 * Kekurangan stok per barang pada satu penjualan.
 * `onHand` = stok semua lokasi aktif saat ini. Bila stok penjualan ini sudah dipotong (`released`),
 * jumlahnya dikembalikan dulu supaya yang dihitung adalah stok sebelum penjualan ini.
 * `released` berupa Map = jumlah yang benar-benar dipotong per barang (dari mutasi stok); barang yang
 * tidak ikut terpotong (mis. belum ada di Master Barang MKR) tidak dikembalikan.
 */
export function computeShortages(lines: ShortageLine[], onHand: Map<string, number>, released: boolean | Map<string, number>): Shortage[] {
  const byRef = new Map<string, { productRef: string; name: string; unit: string | null; saleQty: number }>();
  for (const line of lines) {
    if (!line.productRef || !(line.quantity > 0)) continue;
    const key = refKey(line.productRef);
    const entry = byRef.get(key) ?? { productRef: line.productRef, name: line.name, unit: line.unit, saleQty: 0 };
    entry.saleQty = round(entry.saleQty + line.quantity);
    byRef.set(key, entry);
  }
  return Array.from(byRef.entries())
    .map(([key, entry]) => {
      const deducted = released instanceof Map ? (released.get(key) ?? 0) : released ? entry.saleQty : 0;
      const available = Math.max(0, (onHand.get(key) ?? 0) + deducted);
      return { ...entry, shortage: round(Math.max(0, entry.saleQty - available)) };
    })
    .filter((entry) => entry.shortage > 0);
}

/** Jumlah baru tiap baris setelah toko bawah kirim kurang; dikurangi dari baris terakhir dulu. */
export function reduceLines<T extends { id: string; quantity: number }>(lines: T[], shortfall: number): { id: string; oldQty: number; newQty: number }[] {
  let left = round(shortfall);
  const result: { id: string; oldQty: number; newQty: number }[] = [];
  for (const line of [...lines].reverse()) {
    if (left <= 0) break;
    const take = Math.min(line.quantity, left);
    left = round(left - take);
    result.push({ id: line.id, oldQty: line.quantity, newQty: round(line.quantity - take) });
  }
  return result;
}

export type ShipmentCheckLine = { productRef: string; name: string; unit: string | null; supplied: number };
export type NotaItem = { name: string; quantity: number };

/**
 * Bandingkan total per barang yang diisi di sistem dengan isi nota tulisan (dibaca AI).
 * `similarity` dipakai untuk mencocokkan nama barang di nota dengan nama barang di sistem.
 */
export function compareShipmentWithNota(lines: ShipmentCheckLine[], nota: NotaItem[], similarity: (a: string, b: string) => number) {
  const totals = new Map<string, ShipmentCheckLine>();
  for (const line of lines) {
    const key = refKey(line.productRef);
    const entry = totals.get(key) ?? { ...line, supplied: 0 };
    entry.supplied = round(entry.supplied + line.supplied);
    totals.set(key, entry);
  }
  const notaLeft = nota.filter((item) => item.quantity > 0).map((item) => ({ ...item, used: false }));
  const problems: string[] = [];
  for (const entry of Array.from(totals.values())) {
    if (entry.supplied <= 0) continue;
    let best: (typeof notaLeft)[number] | null = null;
    let bestScore = 0;
    for (const item of notaLeft) {
      if (item.used) continue;
      const score = Math.max(similarity(item.name, entry.name), similarity(item.name, entry.productRef));
      if (score > bestScore) { best = item; bestScore = score; }
    }
    if (!best || bestScore < 0.5) {
      problems.push(`${entry.name}: di sistem ${entry.supplied}, tidak ada di nota`);
      continue;
    }
    best.used = true;
    if (round(best.quantity) !== entry.supplied) problems.push(`${entry.name}: di sistem ${entry.supplied}, di nota ${round(best.quantity)}`);
  }
  for (const item of notaLeft) if (!item.used) problems.push(`${item.name}: di nota ${round(item.quantity)}, tidak ada di sistem`);
  return { match: problems.length === 0, problems };
}
