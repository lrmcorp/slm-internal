import { redirect } from "next/navigation";

/** Nama lama menu Sudah Dibayar. */
export default function SiapDikirimRedirect() {
  redirect("/sudah-dibayar");
}
