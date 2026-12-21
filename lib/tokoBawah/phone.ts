/**
 * Nomor WA ke format 62…: semua selain angka dibuang (spasi, strip, +, dan karakter tak terlihat
 * yang ikut tersalin dari WhatsApp). Awalan 0 atau 8 diganti 62. Null bila bukan nomor HP.
 */
export function normalizeWaNumber(value: string): string | null {
  let digits = value.replace(/\D/g, "");
  if (digits.startsWith("0")) digits = `62${digits.slice(1)}`;
  else if (digits.startsWith("8")) digits = `62${digits}`;
  return /^62\d{8,13}$/.test(digits) ? digits : null;
}
