import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { hasRole } from "@/lib/auth/roles";
import { isJakartaSunday } from "@/lib/auth/sessionToken";
import { LinkThisPhone } from "@/components/bankNotifications/BankNotificationActions";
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
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-5 px-5 py-10">
      <h1 className="text-xl font-bold text-slate-900">HP Notifikasi Bank</h1>
      <p className="text-sm text-slate-700">HP ini hanya meneruskan notifikasi uang masuk myBCA ke SLM. Akun ini tidak bisa membuka penjualan, omset, atau data lain.</p>
      <LinkThisPhone endpoint="/api/bank-notifications/self-link" askName={false} />
      <p className="text-xs text-slate-600">Setelah terhubung dan akses notifikasi diizinkan, aplikasi boleh ditutup. Kalau HP hilang, Owner cukup menekan Cabut di halaman Uang Masuk Bank.</p>
      <LogoutButton className="self-start" label="Keluar" />
    </main>
  );
}
