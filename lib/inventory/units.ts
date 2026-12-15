/** Pilihan satuan saat membuat barang baru, urut sesuai kebiasaan toko. */
export const PRODUCT_UNITS = ["Pak", "Lusin", "Gross", "Koli", "Pcs"] as const;

/** Pilihan satuan; satuan lama yang tidak ada di daftar (mis. "PCS", "Pack") tetap ikut tampil supaya tidak berubah diam-diam. */
export function productUnitOptions(current?: string | null): string[] {
  const value = (current || "").trim();
  if (!value || PRODUCT_UNITS.some((unit) => unit.toLowerCase() === value.toLowerCase())) return [...PRODUCT_UNITS];
  return [...PRODUCT_UNITS, value];
}

/** Samakan penulisan satuan dengan daftar (mis. "lusin" -> "Lusin"); satuan lain dibiarkan. */
export function normalizeProductUnit(value: string): string {
  const trimmed = value.trim();
  return PRODUCT_UNITS.find((unit) => unit.toLowerCase() === trimmed.toLowerCase()) ?? trimmed;
}
