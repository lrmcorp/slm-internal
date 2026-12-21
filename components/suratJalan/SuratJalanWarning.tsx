"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** Pita peringatan di semua halaman selama ada nota toko bawah yang belum cocok atau invoice yang harus diubah manual. */
export function SuratJalanWarning({ count }: { count: number }) {
  // Di halaman Toko Bawah sendiri daftarnya sudah terlihat.
  if (usePathname()?.startsWith("/penjualan/toko-bawah")) return null;
  return (
    <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3">
      <p className="text-sm text-amber-950">
        <b>{count} kiriman toko bawah</b> perlu dicek: nota belum cocok atau nota penjualan harus diubah.
      </p>
      <Link href="/penjualan/toko-bawah" className="inline-flex min-h-11 items-center rounded-lg bg-amber-900 px-4 text-sm font-semibold text-white hover:bg-amber-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-900">
        Cek sekarang
      </Link>
    </div>
  );
}
