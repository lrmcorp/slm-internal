import { redirect } from "next/navigation";

/** Nama lama menu Pembayaran. */
export default function SudahDibayarRedirect() {
  redirect("/pembayaran");
}
