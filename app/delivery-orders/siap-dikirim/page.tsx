import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { getCurrentUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/roles";
import { listShippable } from "@/lib/bankNotifications/store";

export const dynamic = "force-dynamic";

const WHEN = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });

/**
 * Tab Siap Dikirim di Delivery Order: nota yang sudah dibayar dan dikonfirmasi Admin, DO belum selesai.
 * Nota hilang sendiri setelah DO selesai. Tanpa nominal rupiah.
 */
export default async function SiapDikirimPage() {
  const user = await getCurrentUser();
  if (user.id === "unauthenticated") redirect("/login");
  if (!can(user, "do.view")) redirect("/no-access");
  const rows = (await listShippable()).sort((a, b) => (a.confirmedAt ?? "").localeCompare(b.confirmedAt ?? ""));

  return (
    <AppShell>
      <div className="mx-auto max-w-3xl space-y-5">
        <header>
          <h1 className="text-2xl font-bold text-slate-900">Siap Dikirim</h1>
          <p className="mt-1 text-sm text-slate-700">Nota yang sudah dibayar dan dikonfirmasi Admin. Barangnya boleh dipacking dan dikirim. Nota hilang dari daftar setelah DO selesai. Yang paling lama menunggu ada di atas.</p>
        </header>

        {!rows.length ? (
          <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-700">Tidak ada nota yang menunggu dikirim.</p>
        ) : (
          <ul className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white">
            {rows.map((row) => (
              <li key={row.saleId} className="flex items-center gap-3 px-4 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-slate-900">{row.customerName}</p>
                  <p className="truncate text-xs text-slate-600">
                    {row.transactionNumber ?? "Nota"} · dikonfirmasi {row.confirmedAt ? WHEN.format(new Date(row.confirmedAt)) : ""} · {row.packingStatus === "sudah" ? "sudah packing" : "belum packing"}
                  </p>
                </div>
                {row.deliveryOrderId
                  ? <Link href={`/delivery-orders/${row.deliveryOrderId}`} className="inline-flex min-h-11 shrink-0 items-center rounded-lg bg-brand-700 px-3 text-sm font-semibold text-white">Buka DO</Link>
                  : <span className="shrink-0 text-xs text-slate-600">Belum ada DO</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </AppShell>
  );
}
