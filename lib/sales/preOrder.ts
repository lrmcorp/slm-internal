/** PO (pesanan): DP minimal 50% dari total dengan bukti bayar; sisa dilunasi saat barang diambil. */
export const PRE_ORDER_MIN_DP_RATIO = 0.5;

export function preOrderMinimumDp(total: number): number {
  return Math.ceil(Math.max(0, total) * PRE_ORDER_MIN_DP_RATIO);
}

/** Pesan kesalahan bila data PO belum memenuhi syarat; null bila bukan PO atau sudah lengkap. Draft boleh belum lengkap. */
export function preOrderProblem(
  input: { isPreOrder?: boolean; paymentMethod?: string; initialPaymentAmount?: number; dpProofUrl?: string | null; isDraft?: boolean },
  total: number,
): string | null {
  if (!input.isPreOrder) return null;
  if (input.paymentMethod !== "Tempo") return "PO harus memakai pembayaran PO (DP lalu pelunasan saat barang diambil).";
  if (input.isDraft) return null;
  const dp = Number(input.initialPaymentAmount || 0);
  const minimum = preOrderMinimumDp(total);
  const rupiah = (value: number) => `Rp${Math.round(value).toLocaleString("id-ID")}`;
  if (dp < minimum) return `DP PO minimal 50% dari total: ${rupiah(minimum)}.`;
  if (dp >= total) return "DP sudah sama dengan total. Pakai pembayaran Cash atau TF, bukan PO.";
  if (!String(input.dpProofUrl || "").trim()) return "Upload bukti bayar DP untuk PO.";
  return null;
}
