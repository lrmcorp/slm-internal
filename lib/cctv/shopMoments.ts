import { jakartaDateKey } from "@/lib/date/jakarta";

export const MOMENT_TITLES = { open: "Buka", busy: "Ramai", close: "Menjelang tutup" } as const;

export type ShopMoment = {
  id: number;
  kind: keyof typeof MOMENT_TITLES;
  people: number;
  taken_at: string;
  camera: { id: number; name: string; location: string | null } | null;
};

/** Nota yang sah, sudah diringkas: waktu dibuat, total, dan bagian yang dibayar tunai. */
export type SaleMoment = { at: number; total: number; cash: number };

const BEFORE = 10 * 60_000;
const AFTER = 20 * 60_000;

/** Nota dari 10 menit sebelum sampai 20 menit sesudah foto. complete=false selama 20 menit itu belum lewat. */
export function salesAround(takenAt: string, sales: SaleMoment[], now = Date.now()) {
  const taken = Date.parse(takenAt);
  const near = sales.filter((sale) => sale.at >= taken - BEFORE && sale.at <= taken + AFTER);
  return {
    count: near.length,
    total: near.reduce((sum, sale) => sum + sale.total, 0),
    cash: near.reduce((sum, sale) => sum + sale.cash, 0),
    complete: now > taken + AFTER,
  };
}

export function salesPerDay(sales: SaleMoment[]) {
  const days = new Map<string, number>();
  for (const sale of sales) {
    const day = jakartaDateKey(new Date(sale.at));
    days.set(day, (days.get(day) ?? 0) + 1);
  }
  return days;
}
