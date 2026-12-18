import { can, type RoleSubject } from "@/lib/auth/roles";

/** Admin (penjualan) dan tim packing (DO) boleh memotret dan mencocokkan surat jalan toko bawah. */
export function canUseSuratJalan(role: RoleSubject) {
  return can(role, "penjualan.create") || can(role, "do.process");
}
