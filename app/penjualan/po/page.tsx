import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { TempoSaleItems, formatNotaDate } from "@/components/tempo/TempoSaleDetails";
import { can } from "@/lib/auth/roles";
import { getCurrentUser } from "@/lib/auth/session";
import { daysUntil, listPreOrders, type PreOrderStatus } from "@/lib/sales/preOrderList";

export const dynamic = "force-dynamic";

const rupiah = (value: number) => `Rp${Math.round(value).toLocaleString("id-ID")}`;

function deadlineBadge(dueDate: string | null) {
  if (!dueDate) return { text: "Tanpa tanggal", tone: "bg-slate-100 text-slate-700" };
  const days = daysUntil(dueDate);
  if (days < 0) return { text: `Lewat ${-days} hari`, tone: "bg-red-100 text-red-800" };
  if (days === 0) return { text: "Hari ini", tone: "bg-amber-100 text-amber-900" };
  if (days === 1) return { text: "Besok", tone: "bg-amber-50 text-amber-900" };
  return { text: `${days} hari lagi`, tone: "bg-sky-50 text-sky-900" };
}

export default async function PreOrderListPage({ searchParams }: { searchParams?: Promise<{ status?: string }> }) {
  const user = await getCurrentUser();
  if (!can(user, "penjualan.create")) redirect("/no-access");
  const requested = (await searchParams)?.status;
  const status: PreOrderStatus | "semua" = requested === "lunas" || requested === "semua" ? requested : "menunggu";
  const rows = await listPreOrders(status);
  const tabs: { key: typeof status; label: string }[] = [
    { key: "menunggu", label: "Menunggu pelunasan" },
    { key: "lunas", label: "Sudah lunas" },
    { key: "semua", label: "Semua" }
  ];

  return (
    <AppShell>
      <div className="mb-5">
        <h2 className="aj-page-title text-3xl font-bold">Daftar PO</h2>
        <p className="mt-2 text-sm text-slate-600">Pesanan dengan DP. Stok dipotong dan DO dibuat setelah PO dilunasi.</p>
      </div>
      <nav aria-label="Status PO" className="mb-4 flex gap-2 overflow-x-auto">
        {tabs.map((tab) => (
          <Link
            key={tab.key}
            href={tab.key === "menunggu" ? "/penjualan/po" : `/penjualan/po?status=${tab.key}`}
            aria-current={tab.key === status ? "page" : undefined}
            className={`inline-flex min-h-11 shrink-0 items-center rounded-lg border px-4 text-sm font-semibold ${tab.key === status ? "border-brand-700 bg-brand-700 text-white" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}
          >
            {tab.label}
          </Link>
        ))}
      </nav>

      {rows.length === 0 ? (
        <p className="aj-surface rounded-xl p-6 text-center text-sm text-slate-600">
          {status === "menunggu" ? "Tidak ada PO yang menunggu pelunasan." : "Belum ada PO."}
        </p>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {rows.map((row) => {
            const badge = deadlineBadge(row.dueDate);
            return (
              <li key={row.id} className="aj-surface rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-base font-bold text-slate-900">{row.customerName}</p>
                    <p className="mt-0.5 text-xs text-slate-600">
                      Nota <span className="font-mono">{row.transactionNumber || "-"}</span> · dibuat {formatNotaDate(row.createdAt)} · {row.createdByName}
                    </p>
                    {row.customerPhone && <p className="text-xs text-slate-600">{row.customerPhone}</p>}
                  </div>
                  {row.status === "lunas" ? (
                    <span className="shrink-0 rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-800">Lunas</span>
                  ) : (
                    <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${badge.tone}`}>{badge.text}</span>
                  )}
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-sm sm:grid-cols-4">
                  <div><dt className="text-xs text-slate-500">Deadline ambil</dt><dd className="font-semibold text-slate-900">{row.dueDate ? formatNotaDate(`${row.dueDate}T12:00:00+07:00`) : "-"}</dd></div>
                  <div><dt className="text-xs text-slate-500">Total</dt><dd className="font-semibold tabular-nums text-slate-900">{rupiah(row.total)}</dd></div>
                  <div><dt className="text-xs text-slate-500">DP</dt><dd className="font-semibold tabular-nums text-slate-900">{rupiah(row.dp)}</dd></div>
                  <div><dt className="text-xs text-slate-500">Sisa</dt><dd className={`font-bold tabular-nums ${row.remaining > 0 ? "text-amber-800" : "text-emerald-800"}`}>{rupiah(row.remaining)}</dd></div>
                </dl>
                <TempoSaleItems summary={row.summary} />
                <div className="mt-3 flex flex-wrap gap-2">
                  <Link href={`/penjualan/${row.id}`} className="inline-flex min-h-11 items-center rounded-lg bg-brand-700 px-4 text-sm font-semibold text-white hover:bg-brand-800">
                    {row.status === "lunas" ? "Lihat nota" : "Lihat & lunasi"}
                  </Link>
                  {row.dpProofUrl && (
                    <a href={row.dpProofUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50">Bukti DP</a>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </AppShell>
  );
}
