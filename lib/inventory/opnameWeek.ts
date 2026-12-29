/** Minggu opname: Senin 00.00 sampai Senin berikutnya 00.00 WIB. Murni, supaya mudah dites. */
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function opnameWeekRange(date: Date): { start: Date; end: Date } {
  const wib = new Date(date.getTime() + WIB_OFFSET_MS);
  const daysFromMonday = (wib.getUTCDay() + 6) % 7;
  const mondayWib = Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth(), wib.getUTCDate() - daysFromMonday);
  const start = new Date(mondayWib - WIB_OFFSET_MS);
  return { start, end: new Date(start.getTime() + 7 * DAY_MS) };
}

export type OpnameDifferenceLine = { differenceQty: number; unitCost: number };

/** Nilai selisih: kurang (rugi), lebih, dan bersih. Nilai = selisih qty x harga modal per satuan. */
export function summarizeOpnameDifferences(lines: OpnameDifferenceLine[]) {
  let lossQty = 0, lossValue = 0, gainQty = 0, gainValue = 0;
  for (const line of lines) {
    const value = Math.round(line.differenceQty * line.unitCost * 100) / 100;
    if (line.differenceQty < 0) { lossQty += -line.differenceQty; lossValue += -value; }
    else if (line.differenceQty > 0) { gainQty += line.differenceQty; gainValue += value; }
  }
  const round = (n: number) => Math.round(n * 100) / 100;
  return { lossQty: round(lossQty), lossValue: round(lossValue), gainQty: round(gainQty), gainValue: round(gainValue), netValue: round(gainValue - lossValue) };
}
