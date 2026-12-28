import "server-only";
import { prisma } from "@/lib/db/prisma";
import { can, type Role, type RoleSubject } from "@/lib/auth/roles";
import { getTempoMetricsSummary } from "@/lib/tempo/store";
import { canUseSuratJalan } from "@/lib/suratJalan/access";
import { countTokoBawahAttention } from "@/lib/tokoBawah/store";
import { countPaidUnconfirmed, countShippable } from "@/lib/bankNotifications/store";

export type NavBadge = { count: number; title: string };
export type NavBadges = Partial<Record<string, NavBadge>>;

async function safe<T>(work: () => Promise<T>): Promise<T | null> {
  try {
    return await work();
  } catch {
    return null;
  }
}

/** Angka kecil di menu: hal yang perlu ditindaklanjuti. Gagal hitung = tanpa angka, halaman tetap tampil. */
export async function getNavBadges(role: RoleSubject): Promise<NavBadges> {
  const badges: NavBadges = {};
  const canTempo = can(role, "tempo.view");
  const canTempoDue = can(role, "tempo.view_due");
  const [openDo, tempo, suratJalan, readyToShip, shippable] = await Promise.all([
    can(role, "do.view") ? safe(() => prisma.deliveryOrder.count({ where: { status: { not: "selesai" }, salesRecord: { approvalStatus: { not: "cancelled" } } } })) : null,
    canTempo || canTempoDue ? safe(() => getTempoMetricsSummary({})) : null,
    canUseSuratJalan(role) ? safe(() => countTokoBawahAttention()) : null,
    can(role, "penjualan.create") ? safe(() => countPaidUnconfirmed()) : null,
    can(role, "do.view") ? safe(() => countShippable()) : null
  ]);
  // Angka di tab Siap Dikirim (di dalam Delivery Order).
  if (shippable) badges["tab:/delivery-orders/siap-dikirim"] = { count: shippable, title: `${shippable} nota sudah dibayar dan siap dikirim` };
  if (readyToShip) badges["sudah-dibayar"] = { count: readyToShip, title: `${readyToShip} nota sudah dibayar, belum dikonfirmasi` };
  if (suratJalan) {
    const count = suratJalan.open + suratJalan.check;
    if (count) badges["toko-bawah"] = { count, title: `${suratJalan.open} pesanan menunggu toko bawah, ${suratJalan.check} kiriman perlu dicek` };
    // Pita peringatan: nota toko bawah yang tidak cocok atau invoice yang harus diubah manual.
    if (suratJalan.check) badges["toko-bawah-cek"] = { count: suratJalan.check, title: "Kiriman toko bawah perlu dicek" };
  }
  if (openDo) badges.do = { count: openDo, title: `${openDo} Delivery Order belum selesai` };
  if (tempo) {
    // Admin dan Owner sama-sama melihat nota lewat jatuh tempo dan jatuh tempo <= 3 hari.
    const count = tempo.overdue.count + tempo.comingSoonH3.count;
    if (count) badges.tempo = { count, title: `${count} nota tempo lewat jatuh tempo atau jatuh tempo ≤ 3 hari` };
  }
  return badges;
}
