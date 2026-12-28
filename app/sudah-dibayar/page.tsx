import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { getCurrentUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/roles";
import { formatJakartaDateTime } from "@/lib/date/jakarta";
import { listPaid, rematchOpen, type PaidRow } from "@/lib/bankNotifications/store";
import { ConfirmPaidButton } from "@/components/bankNotifications/BankNotificationActions";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ tab?: string }> };

const DAY = new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

function dayLabel(key: string) {
  const now = Date.now() + 7 * 3600_000;
  if (key === new Date(now).toISOString().slice(0, 10)) return "Hari ini";
  if (key === new Date(now - 86_400_000).toISOString().slice(0, 10)) return "Kemarin";
  return DAY.format(new Date(`${key}T00:00:00Z`));
}

function DoStatus({ row }: { row: PaidRow }) {
  if (!row.deliveryOrderId) return null;
  if (row.doStatus === "selesai") return <span className="text-xs text-slate-600">DO selesai</span>;
  if (row.packingStatus === "sudah") return <span className="text-xs text-slate-600">Sudah packing</span>;
  return <span className="text-xs text-slate-600">Belum packing</span>;
}

/** Nota yang transfernya sudah masuk ke rekening (terverifikasi dari notifikasi bank). Tanpa nominal. */
export default async function SudahDibayarPage({ searchParams }: Props) {
  const user = await getCurrentUser();
  if (user.id === "unauthenticated") redirect("/login");
  if (!can(user, "do.view")) redirect("/no-access");
  const all = (await searchParams).tab === "semua";
  await rematchOpen().catch(() => undefined);
  const rows = await listPaid(!all);
  const days = Array.from(new Set(rows.map((r) => r.dayKey)));

  return (
    <AppShell>
      <div className="mx-auto max-w-3xl space-y-5 px-4 py-6 sm:px-6">
        <header>
          <h1 className="text-2xl font-bold text-slate-900">Sudah Dibayar</h1>
          <p className="mt-1 text-sm text-slate-700">Nota yang transfernya sudah masuk ke rekening dan terverifikasi. Tekan Konfirmasi setelah dicek, nota hilang dari daftar.</p>
        </header>

        <nav aria-label="Tampilan" className="flex gap-2">
          {[["", "Belum dikonfirmasi"], ["semua", "Semua (14 hari)"]].map(([key, label]) => {
            const active = (key === "semua") === all;
            return (
              <Link key={key} href={key ? `/sudah-dibayar?tab=${key}` : "/sudah-dibayar"} aria-current={active ? "page" : undefined}
                className={`min-h-11 rounded-lg px-4 py-2.5 text-sm font-semibold ${active ? "bg-brand-700 text-white" : "border border-slate-300 bg-white text-slate-800"}`}>
                {label}
              </Link>
            );
          })}
        </nav>

        {!rows.length && (
          <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-700">
            {all ? "Belum ada transfer yang terverifikasi dalam 14 hari terakhir." : "Tidak ada nota yang menunggu konfirmasi."}
          </p>
        )}

        {days.map((day) => {
          const list = rows.filter((r) => r.dayKey === day);
          return (
            <section key={day} aria-labelledby={`hari-${day}`} className="space-y-2">
              <h2 id={`hari-${day}`} className="text-sm font-bold text-slate-900">{dayLabel(day)} <span className="font-normal text-slate-600">· {list.length} nota</span></h2>
              <ul className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white">
                {list.map((row) => (
                  <li key={row.saleId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 p-4">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-slate-900">{row.customerName}</p>
                      <p className="text-xs text-slate-600">{row.transactionNumber ?? "Nota"} · uang masuk {formatJakartaDateTime(row.verifiedAt)}</p>
                      <p className="mt-0.5 flex flex-wrap gap-x-3"><DoStatus row={row} />{row.deliveryOrderId && <Link href={`/delivery-orders/${row.deliveryOrderId}`} className="text-xs font-semibold text-brand-800 underline">Buka DO</Link>}</p>
                    </div>
                    {row.confirmedAt
                      ? <span className="text-xs text-slate-600">Dikonfirmasi {row.confirmedByName ?? ""}</span>
                      : <ConfirmPaidButton saleId={row.saleId} />}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </AppShell>
  );
}
