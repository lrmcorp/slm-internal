import { redirect } from "next/navigation";

/** Surat Jalan Bawah diganti alur Toko Bawah (pesanan stok kosong + nota dari toko bawah). */
export default function SuratJalanPage() {
  redirect("/penjualan/toko-bawah");
}
