import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { hasRole } from "@/lib/auth/roles";
import { canUseSuratJalan } from "@/lib/suratJalan/access";
import { getTokoBawahSettings } from "@/lib/tokoBawah/settings";

export const dynamic = "force-dynamic";

/** Halaman awal akun Toko Bawah: langsung ke halaman surat jalan dan invoice. */
export default async function TokoBawahHome() {
  const user = await getCurrentUser();
  if (!hasRole(user, "TOKO_BAWAH") && !canUseSuratJalan(user)) redirect("/no-access");
  const { token } = await getTokoBawahSettings();
  redirect(`/toko-bawah/${token}`);
}
