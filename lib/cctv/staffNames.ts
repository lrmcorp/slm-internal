import "server-only";

import { prisma } from "@/lib/db/prisma";

/** Nama yang bisa dipilih untuk wajah dari CCTV: karyawan aktif dan pengguna MKR aktif, tanpa nama ganda. */
export async function listStaffNames(): Promise<string[]> {
  try {
    const [employees, users] = await Promise.all([
      prisma.employee.findMany({ where: { isActive: true }, select: { name: true } }),
      prisma.user.findMany({ where: { isActive: true, role: { notIn: ["OWNER", "HP_BANK"] } }, select: { name: true } }),
    ]);
    return uniqueNames([...employees, ...users].map((row) => row.name));
  } catch (error) {
    // Tanpa daftar ini nama tetap bisa diketik.
    console.error("[cctv] daftar karyawan gagal dibaca:", error instanceof Error ? error.message : error);
    return [];
  }
}

export function uniqueNames(names: (string | null | undefined)[]): string[] {
  const found = new Map<string, string>();
  for (const raw of names) {
    const name = raw?.trim().replace(/\s+/g, " ");
    if (name && name.length <= 80 && !found.has(name.toLowerCase())) found.set(name.toLowerCase(), name);
  }
  return Array.from(found.values()).sort((a, b) => a.localeCompare(b, "id"));
}
