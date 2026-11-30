/** Pilihan keperluan "Uang Kecil" untuk sales di lapangan. Dipakai form dan server. */
export const QUICK_EXPENSE_PURPOSES = [
  "Ongkos kirim",
  "Parkir",
  "Bensin / transport",
  "Makan & minum",
  "Fotokopi / cetak",
  "Lain-lain"
] as const;

export type QuickExpensePurpose = (typeof QUICK_EXPENSE_PURPOSES)[number];

/** Batas satu kali input, supaya salah ketik nol tidak lolos (mis. 50.000.000 untuk 50.000). */
export const QUICK_EXPENSE_MAX = 1_000_000;

export const QUICK_EXPENSE_MARKER = "Uang kecil";

export function isQuickExpensePurpose(value: unknown): value is QuickExpensePurpose {
  return typeof value === "string" && (QUICK_EXPENSE_PURPOSES as readonly string[]).includes(value);
}
