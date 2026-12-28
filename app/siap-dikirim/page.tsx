import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { getCurrentUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/roles";
import { formatJakartaDateTime } from "@/lib/date/jakarta";
import { listReadyToShip, rematchOpen, type ReadyToShipRow } from "@/lib/bankNotifications/store";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ tab?: string }> };

const DAY = new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

function dayLabel(key: string) {
  const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() + 7 * 3600_000 - 86_400_000).toISOString().slice(0, 10);
  if (key === today) return "Hari ini";
  if (key === yesterday) return "Kemarin";
  return DAY.format(new Date(`${key}T00:00:00Z`));
}

function DoStatus({ row }: { row: ReadyToShipRow }) {
  if (!row.deliveryOrderId) return <span className="text-xs text-slate-600">Belum ada DO</span>;
  if (row.doStatus === "selesai") return <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">Sudah dikirim</span>;
  if (row.packingStatus === "sudah") return <span className="rounded bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-900">Sudah packing, belum kirim</span>;
  return <span className="rounded bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-900">Bisa dikirim</span>;
}

/** Nota yang transfernya sudah masuk ke rekening (terverifikasi dari notifikasi bank). Tanpa nominal. */
export default async function SiapDikirimPage({ searchParams }: Props) {
  const user = await getCurrentUser();
  if (user.id === "unauthenticated") redirect("/login");
  if (!can(user, "do.view")) redirect("/no-access");
  const all = (await searchParams).tab === "semua";
  await rematchOpen().catch(() => undefined);
  const rows = await listReadyToShip(!all);
  const days = Array.from(new Set(rows.map((r) => r.dayKey)));

  return (
    <AppShell>
      <div className="mx-auto max-w-3xl space-y-5 px-4 py-6 sm:px-6">
        <header>
          <h1 className="text-2xl font-bold text-slate-900">Siap Dikirim</h1>
          <p className="mt-1 text-sm text-slate-700">Nota yang transfernya sudah masuk ke rekening. Barangnya boleh dipacking dan dikirim.</p>
        </header>

        <nav aria-label="Tampilan" className="flex gap-2">
          {[["", "Belum dikirim"], ["semua", "Semua (14 hari)"]].map(([key, label]) => (
            <Link key={key} href={key ? `/siap-dikirim?tab=${key}` : "/siap-dikirim"} aria-current={(key === "semua") === all ? "page" : undefined}
              className={`min-h-11 rounded-lg px-4 py-2.5 text-sm font-semibold ${(key === "semua") === all ? "bg-brand-700 text-white" : "border border-slate-300 bg-white text-slate-800"}`}>
              {label}
            </Link>
          ))}
        </nav>

        {!rows.length && (
          <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-700">
            {all ? "Belum ada transfer yang terverifikasi dalam 14 hari terakhir." : "Semua nota yang sudah dibayar sudah dikirim."}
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
                    </div>
                    <div className="flex items-center gap-3">
                      <DoStatus row={row} />
                      {row.deliveryOrderId && (
                        <Link href={`/delivery-orders/${row.deliveryOrderId}`} className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-800">Buka DO</Link>
                      )}
                    </div>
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
