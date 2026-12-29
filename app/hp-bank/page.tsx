import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { hasRole } from "@/lib/auth/roles";
import { isJakartaSunday } from "@/lib/auth/sessionToken";
import { HpBankScreen } from "@/components/bankNotifications/BankNotificationActions";
import { LogoutButton } from "@/components/layout/LogoutButton";

export const dynamic = "force-dynamic";

/** Satu-satunya halaman akun HP Notifikasi Bank: tidak menampilkan penjualan, omset, atau nominal apa pun. */
export default async function HpBankPage() {
  if (isJakartaSunday()) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-3 px-5 py-10">
        <h1 className="text-xl font-bold text-slate-900">Hari Minggu libur</h1>
        <p className="text-sm text-slate-700">Halaman HP Notifikasi Bank tidak bisa dibuka hari Minggu. Notifikasi bank tetap terkirim, dan Senin halaman ini terbuka lagi tanpa login ulang.</p>
      </main>
    );
  }
  const user = await getCurrentUser();
  if (user.id === "unauthenticated") redirect("/login");
  if (!hasRole(user, "HP_BANK") && user.role !== "OWNER") redirect("/no-access");
  return <HpBankScreen logout={<LogoutButton className="self-start" label="Keluar" />} />;
}
