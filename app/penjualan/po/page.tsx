import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { TempoSaleItems, formatNotaDate } from "@/components/tempo/TempoSaleDetails";
import { can } from "@/lib/auth/roles";
import { getCurrentUser } from "@/lib/auth/session";
import { daysUntil, listPreOrders, type PreOrderStatus } from "@/lib/sales/preOrderList";

export const dynamic = "force-dynamic";

const rupiah = (value: number) => `Rp${Math.round(value).toLocaleString("id-ID")}`;

type Urgency = "late" | "today" | "soon" | "later" | "none";

/** Teks deadline selalu ada di samping warna, jadi status tidak bergantung pada warna saja. */
function deadlineInfo(dueDate: string | null): { text: string; urgency: Urgency } {
  if (!dueDate) return { text: "Tanpa tanggal", urgency: "none" };
  const days = daysUntil(dueDate);
  if (days < 0) return { text: `Lewat ${-days} hari`, urgency: "late" };
  if (days === 0) return { text: "Hari ini", urgency: "today" };
  if (days === 1) return { text: "Besok", urgency: "soon" };
  return { text: `${days} hari lagi`, urgency: "later" };
}

// Kontras teks badge ≥ 7:1 pada latarnya (red-800/red-100, amber-900/amber-100, slate-800/slate-100, emerald-900/emerald-100).
const URGENCY_STYLE: Record<Urgency | "paid", { badge: string; edge: string }> = {
  late: { badge: "bg-red-100 text-red-800 ring-red-300", edge: "border-l-red-600" },
  today: { badge: "bg-amber-100 text-amber-900 ring-amber-300", edge: "border-l-amber-500" },
  soon: { badge: "bg-amber-100 text-amber-900 ring-amber-300", edge: "border-l-amber-500" },
  later: { badge: "bg-slate-100 text-slate-800 ring-slate-300", edge: "border-l-slate-300" },
  none: { badge: "bg-slate-100 text-slate-800 ring-slate-300", edge: "border-l-slate-300" },
  paid: { badge: "bg-emerald-100 text-emerald-900 ring-emerald-300", edge: "border-l-emerald-600" }
};

export default async function PreOrderListPage({ searchParams }: { searchParams?: Promise<{ status?: string }> }) {
  const user = await getCurrentUser();
  if (!can(user, "penjualan.create")) redirect("/no-access");
  const requested = (await searchParams)?.status;
  const status: PreOrderStatus | "semua" = requested === "lunas" || requested === "semua" ? requested : "menunggu";
  const rows = await listPreOrders(status);
  const tabs: { key: typeof status; label: string }[] = [
    { key: "menunggu", label: "Menunggu" },
    { key: "lunas", label: "Lunas" },
    { key: "semua", label: "Semua" }
  ];

  const waiting = rows.filter((row) => row.status === "menunggu");
  const lateCount = waiting.filter((row) => row.dueDate && daysUntil(row.dueDate) < 0).length;
  const remainingTotal = waiting.reduce((sum, row) => sum + row.remaining, 0);

  return (
    <AppShell>
      <div className="mb-5">
        <h2 className="aj-page-title text-2xl font-bold sm:text-3xl">Daftar PO</h2>
        <p className="mt-1 text-sm text-slate-700">Pesanan dengan DP. Stok dipotong dan DO dibuat setelah PO dilunasi.</p>
      </div>

      <nav aria-label="Status PO" className="mb-4 grid grid-cols-3 gap-1 rounded-xl bg-slate-200/70 p-1 sm:inline-grid sm:w-auto">
        {tabs.map((tab) => (
          <Link
            key={tab.key}
            href={tab.key === "menunggu" ? "/penjualan/po" : `/penjualan/po?status=${tab.key}`}
            aria-current={tab.key === status ? "page" : undefined}
            className={`flex min-h-11 items-center justify-center rounded-lg px-3 text-center text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 sm:px-5 ${tab.key === status ? "bg-white text-slate-900 shadow-sm" : "text-slate-700 hover:bg-white/60"}`}
          >
            {tab.label}
          </Link>
        ))}
      </nav>

      {status === "menunggu" && waiting.length > 0 && (
        <dl className="mb-4 grid grid-cols-2 rounded-xl border border-slate-200 bg-white text-center sm:grid-cols-3 sm:divide-x sm:divide-slate-200">
          <div className="border-r border-slate-200 px-2 py-3 sm:border-r-0"><dt className="text-xs font-medium text-slate-700">Menunggu</dt><dd className="mt-0.5 text-lg font-bold tabular-nums text-slate-900">{waiting.length}</dd></div>
          <div className="px-2 py-3"><dt className="text-xs font-medium text-slate-700">Lewat deadline</dt><dd className={`mt-0.5 text-lg font-bold tabular-nums ${lateCount ? "text-red-700" : "text-slate-900"}`}>{lateCount}</dd></div>
          <div className="col-span-2 border-t border-slate-200 px-2 py-3 sm:col-span-1 sm:border-t-0"><dt className="text-xs font-medium text-slate-700">Sisa ditagih</dt><dd className="mt-0.5 whitespace-nowrap text-lg font-bold tabular-nums text-slate-900">{rupiah(remainingTotal)}</dd></div>
        </dl>
      )}

      {rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <p className="font-semibold text-slate-900">{status === "menunggu" ? "Tidak ada PO yang menunggu pelunasan." : "Belum ada PO."}</p>
          <p className="mt-1 text-sm text-slate-700">PO dibuat dari Input Penjualan dengan Status Pembayaran PO.</p>
        </div>
      ) : (
        <ul className="space-y-3">
          {rows.map((row) => {
            const deadline = deadlineInfo(row.dueDate);
            const style = URGENCY_STYLE[row.status === "lunas" ? "paid" : deadline.urgency];
            return (
              <li key={row.id} className={`rounded-xl border border-l-4 border-slate-200 bg-white p-4 ${style.edge} md:grid md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)_auto] md:items-start md:gap-5`}>
                <div className="min-w-0">
                  <div className="flex items-start justify-between gap-3 md:block">
                    <p className="text-base font-bold leading-snug text-slate-900 [overflow-wrap:anywhere]">{row.customerName}</p>
                    <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ring-1 ring-inset md:hidden ${style.badge}`}>
                      {row.status === "lunas" ? "Lunas" : deadline.text}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-slate-700">
                    Nota <span className="font-mono">{row.transactionNumber || "-"}</span>
                    {row.customerPhone && <> · <a className="whitespace-nowrap underline-offset-2 hover:underline" href={`tel:${row.customerPhone}`}>{row.customerPhone}</a></>}
                  </p>
                  <p className="text-xs text-slate-700">Dibuat {formatNotaDate(row.createdAt)} oleh {row.createdByName}</p>
                  {/* Desktop: daftar barang di kolom pertama supaya kartu tidak memanjang. */}
                  <div className="hidden md:block"><TempoSaleItems summary={row.summary} /></div>
                </div>

                <div className="mt-3 flex items-baseline justify-between gap-3 border-t border-slate-100 pt-3 md:mt-0 md:block md:border-0 md:pt-0">
                  <p className="text-xs font-medium text-slate-700">Deadline ambil</p>
                  <p className="text-right font-semibold text-slate-900 md:text-left">
                    {row.dueDate ? formatNotaDate(`${row.dueDate}T12:00:00+07:00`) : "-"}
                    <span className={`mt-1.5 hidden w-fit rounded-full px-2.5 py-0.5 text-xs font-bold ring-1 ring-inset md:block ${style.badge}`}>
                      {row.status === "lunas" ? "Lunas" : deadline.text}
                    </span>
                  </p>
                </div>

                <dl className="mt-2 grid grid-cols-3 gap-2 text-sm md:mt-0 md:grid-cols-1 md:gap-1">
                  <div className="md:flex md:justify-between md:gap-3"><dt className="text-xs font-medium text-slate-700 md:text-sm">Total</dt><dd className="font-semibold tabular-nums text-slate-900">{rupiah(row.total)}</dd></div>
                  <div className="md:flex md:justify-between md:gap-3"><dt className="text-xs font-medium text-slate-700 md:text-sm">DP</dt><dd className="font-semibold tabular-nums text-slate-900">{rupiah(row.dp)}</dd></div>
                  <div className="md:flex md:justify-between md:gap-3"><dt className="text-xs font-medium text-slate-700 md:text-sm">Sisa</dt><dd className={`font-bold tabular-nums ${row.remaining > 0 ? "text-red-700" : "text-emerald-800"}`}>{rupiah(row.remaining)}</dd></div>
                </dl>

                <div className="mt-3 grid grid-cols-2 gap-2 md:mt-0 md:flex md:flex-col">
                  <Link href={`/penjualan/${row.id}`} className={`flex min-h-11 items-center justify-center rounded-lg bg-brand-700 px-4 text-sm font-semibold text-white hover:bg-brand-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${row.dpProofUrl ? "" : "col-span-2"}`}>
                    {row.status === "lunas" ? "Lihat nota" : "Lihat & lunasi"}
                  </Link>
                  {row.dpProofUrl && (
                    <a href={row.dpProofUrl} target="_blank" rel="noreferrer" className="flex min-h-11 items-center justify-center rounded-lg border border-slate-400 bg-white px-4 text-sm font-semibold text-slate-900 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">Bukti DP</a>
                  )}
                </div>

                <div className="md:hidden">
                  <TempoSaleItems summary={row.summary} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </AppShell>
  );
}
