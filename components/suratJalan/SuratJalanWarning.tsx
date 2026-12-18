"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** Pita peringatan di semua halaman sampai setiap foto surat jalan sudah dipilih notanya. */
export function SuratJalanWarning({ count }: { count: number }) {
  // Di halaman Surat Jalan sendiri daftarnya sudah terlihat.
  if (usePathname()?.startsWith("/penjualan/surat-jalan")) return null;
  return (
    <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3">
      <p className="text-sm text-amber-950">
        <b>{count} foto surat jalan</b> belum dipilih nota penjualannya.
      </p>
      <Link href="/penjualan/surat-jalan" className="inline-flex min-h-11 items-center rounded-lg bg-amber-900 px-4 text-sm font-semibold text-white hover:bg-amber-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-900">
        Pilih notanya
      </Link>
    </div>
  );
}
