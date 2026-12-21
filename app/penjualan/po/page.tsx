import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { formatNotaDate } from "@/components/tempo/TempoSaleDetails";
import { can } from "@/lib/auth/roles";
import { getCurrentUser } from "@/lib/auth/session";
import { daysUntil, listPreOrders, type PreOrderStatus } from "@/lib/sales/preOrderList";
import { groupPreOrdersByProduct, type PreOrderProductGroup } from "@/lib/sales/preOrderByProduct";
import { loadKoliBySku } from "@/lib/sales/preOrderProductInfo";
import type { ProductKoliInfo } from "@/lib/sales/preOrderByProduct";

export const dynamic = "force-dynamic";

const rupiah = (value: number) => `Rp${Math.round(value).toLocaleString("id-ID")}`;
const qty = (value: number) => value.toLocaleString("id-ID", { maximumFractionDigits: 2 });

function poHref(status: string, view: string) {
  const params = new URLSearchParams();
  if (status !== "menunggu") params.set("status", status);
  if (view === "po") params.set("lihat", "po");
  const query = params.toString();
  return query ? `/penjualan/po?${query}` : "/penjualan/po";
}

function customerList(group: PreOrderProductGroup) {
  return group.customers.map((c) => `${c.name}${c.source ? " (MJ)" : ""} ${qty(c.quantity)}`).join(" · ");
}

/** "2 krt + 10" dari jumlah dan isi per koli; null bila isi per koli tidak diketahui. */
function koliBreakdown(quantity: number, perKoli: number | null | undefined) {
  if (!perKoli || perKoli <= 0) return null;
  const full = Math.floor(quantity / perKoli + 1e-9);
  const rest = Math.round((quantity - full * perKoli) * 100) / 100;
  if (full === 0) return "< 1 krt";
  return `${full} krt${rest > 0 ? ` + ${qty(rest)}` : ""}`;
}

const shortDate = (value: string) => formatNotaDate(value.length === 10 ? `${value}T12:00:00+07:00` : value);

function DueBadge({ due }: { due: string | null }) {
  if (!due) return <span className="text-slate-700">-</span>;
  const info = deadlineInfo(due);
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5">
      <span className="font-medium text-slate-900">{shortDate(due)}</span>
      <span className={`rounded-full px-2 py-0.5 text-xs font-bold ring-1 ring-inset ${URGENCY_STYLE[info.urgency].badge}`}>{info.text}</span>
    </span>
  );
}

/** Ringkasan per kode barang: karton, target ambil terdekat, PO terlama, customer, nominal. */
function ProductView({ groups }: { groups: PreOrderProductGroup[] }) {
  const totalNominal = groups.reduce((sum, g) => sum + g.nominal, 0);
  const koliKnown = groups.filter((g) => g.koli != null);
  const totalKoli = koliKnown.reduce((sum, g) => sum + (g.koli ?? 0), 0);
  const koliText = (g: PreOrderProductGroup) => koliBreakdown(g.quantity, g.perKoli) ?? "– krt";
  if (groups.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
        <p className="font-semibold text-slate-900">Belum ada barang PO di tab ini.</p>
      </div>
    );
  }
  return (
    <>
      <dl className="mb-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white px-3 py-2">
          <dt className="text-xs text-slate-700">Kode barang</dt>
          <dd className="text-lg font-bold tabular-nums text-slate-900">{groups.length}</dd>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white px-3 py-2">
          <dt className="text-xs text-slate-700">Total karton</dt>
          <dd className="text-lg font-bold tabular-nums text-slate-900">{qty(Math.round(totalKoli * 10) / 10)}</dd>
        </div>
        <div className="col-span-2 rounded-xl border border-slate-200 bg-white px-3 py-2 sm:col-span-1">
          <dt className="text-xs text-slate-700">Total PO</dt>
          <dd className="text-lg font-bold tabular-nums text-slate-900 [overflow-wrap:anywhere]">{rupiah(totalNominal)}</dd>
        </div>
      </dl>
      {koliKnown.length < groups.length && <p className="mb-3 text-xs text-slate-700">{groups.length - koliKnown.length} barang belum ada isi per koli di Master Barang, jadi kartonnya belum dihitung.</p>}

      <div className="hidden overflow-hidden rounded-xl border border-slate-200 bg-white xl:block">
        <table className="w-full table-fixed text-sm">
          <colgroup>
            <col className="w-64" />
            <col className="w-36" />
            <col className="w-52" />
            <col className="w-32" />
            <col />
            <col className="w-36" />
          </colgroup>
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold text-slate-700">
            <tr>
              <th scope="col" className="px-4 py-2.5">Barang</th>
              <th scope="col" className="px-3 py-2.5 text-right">Karton · jumlah</th>
              <th scope="col" className="px-3 py-2.5">Target terdekat</th>
              <th scope="col" className="px-3 py-2.5">PO terlama</th>
              <th scope="col" className="px-3 py-2.5">Customer</th>
              <th scope="col" className="px-4 py-2.5 text-right">Nominal PO</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {groups.map((g) => (
              <tr key={g.code} className="align-top">
                <td className="px-4 py-2.5">
                  <p className="font-semibold text-slate-900 [overflow-wrap:anywhere]">{g.name || g.code}</p>
                  <p className="text-xs text-slate-700"><span className="font-mono">{g.code}</span> · {g.poCount} PO</p>
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                  <p className="font-bold text-slate-900">{koliText(g)}</p>
                  <p className="text-xs text-slate-700">{qty(g.quantity)} {g.unit ?? ""}</p>
                </td>
                <td className="px-3 py-2.5"><DueBadge due={g.nearestDue} /></td>
                <td className="whitespace-nowrap px-3 py-2.5 text-slate-900">{g.oldestPoAt ? shortDate(g.oldestPoAt) : "-"}</td>
                <td className="px-3 py-2.5 text-slate-800">{customerList(g)}</td>
                <td className="whitespace-nowrap px-4 py-2.5 text-right font-bold tabular-nums text-slate-900">{rupiah(g.nominal)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white xl:hidden">
        {groups.map((g) => (
          <li key={g.code} className="px-4 py-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-semibold leading-snug text-slate-900 [overflow-wrap:anywhere]">{g.name || g.code}</p>
                <p className="mt-0.5 text-xs text-slate-700"><span className="font-mono">{g.code}</span> · {g.poCount} PO · {rupiah(g.nominal)}</p>
              </div>
              <div className="shrink-0 text-right tabular-nums">
                <p className="text-base font-bold text-slate-900">{koliText(g)}</p>
                <p className="text-xs text-slate-700">{qty(g.quantity)} {g.unit ?? ""}</p>
              </div>
            </div>
            <dl className="mt-2 grid grid-cols-2 gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm">
              <div>
                <dt className="text-xs text-slate-700">Target terdekat</dt>
                <dd className="mt-0.5"><DueBadge due={g.nearestDue} /></dd>
              </div>
              <div>
                <dt className="text-xs text-slate-700">PO terlama</dt>
                <dd className="mt-0.5 font-medium text-slate-900">{g.oldestPoAt ? shortDate(g.oldestPoAt) : "-"}</dd>
              </div>
            </dl>
            <p className="mt-2 text-sm text-slate-800 [overflow-wrap:anywhere]">{customerList(g)}</p>
          </li>
        ))}
      </ul>
    </>
  );
}

type KoliMap = Map<string, ProductKoliInfo>;
type GlanceItem = { code: string; name: string | null; quantity: number; unit: string | null };

/** "2 krt + 10" dari jumlah dan isi per koli di Master Barang; null bila isi per koli belum diisi. */
function itemKoliText(item: GlanceItem, koli: KoliMap) {
  return koliBreakdown(item.quantity, koli.get(item.code.trim().toUpperCase())?.unitsPerKoli);
}

/** Barang PO langsung terlihat: kode, nama, jumlah + satuan, dan karton. */
function ItemGlance({ items, koli }: { items: GlanceItem[]; koli: KoliMap }) {
  if (items.length === 0) return <p className="mt-1 text-xs text-slate-700">Tanpa barang</p>;
  return (
    <ul className="mt-2 divide-y divide-slate-100 rounded-lg bg-slate-50 text-sm">
      {items.map((item, index) => {
        const k = itemKoliText(item, koli);
        const unit = item.unit || koli.get(item.code.trim().toUpperCase())?.unit || "";
        return (
          <li key={`${item.code}-${index}`} className="flex items-start justify-between gap-3 px-3 py-1.5">
            <span className="min-w-0 text-slate-900 [overflow-wrap:anywhere]">
              <span className="font-mono text-xs text-slate-700">{item.code}</span>{item.name ? ` ${item.name}` : ""}
            </span>
            <span className="shrink-0 text-right tabular-nums text-slate-900">
              <b>{qty(item.quantity)}</b> {unit}
              {k && <span className="block text-xs font-semibold text-slate-700">{k}</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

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

export default async function PreOrderListPage({ searchParams }: { searchParams?: Promise<{ status?: string; lihat?: string }> }) {
  const user = await getCurrentUser();
  if (!can(user, "penjualan.create")) redirect("/no-access");
  const params = await searchParams;
  const requested = params?.status;
  const view = params?.lihat === "po" ? "po" : "barang";
  const status: PreOrderStatus | "semua" = requested === "lunas" || requested === "semua" ? requested : "menunggu";
  const rows = await listPreOrders(status, view === "barang" ? 500 : 100);
  const koliBySku = await loadKoliBySku(rows.flatMap((row) => row.summary?.items.map((item) => item.code) ?? []));
  const groups = view === "barang" ? groupPreOrdersByProduct(rows, koliBySku) : [];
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
            href={poHref(tab.key, view)}
            aria-current={tab.key === status ? "page" : undefined}
            className={`flex min-h-11 items-center justify-center rounded-lg px-3 text-center text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 sm:px-5 ${tab.key === status ? "bg-white text-slate-900 shadow-sm" : "text-slate-700 hover:bg-white/60"}`}
          >
            {tab.label}
          </Link>
        ))}
      </nav>

      <nav aria-label="Tampilan" className="mb-4 ml-0 grid grid-cols-2 gap-1 rounded-xl bg-slate-200/70 p-1 sm:ml-2 sm:inline-grid sm:w-auto">
        {([["barang", "Ringkasan barang"], ["po", "Per PO"]] as const).map(([key, label]) => (
          <Link
            key={key}
            href={poHref(status, key)}
            aria-current={key === view ? "page" : undefined}
            className={`flex min-h-11 items-center justify-center rounded-lg px-3 text-center text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 sm:px-5 ${key === view ? "bg-white text-slate-900 shadow-sm" : "text-slate-700 hover:bg-white/60"}`}
          >
            {label}
          </Link>
        ))}
      </nav>

      {view === "barang" ? (
        <ProductView groups={groups} />
      ) : (<>
      {status === "menunggu" && waiting.length > 0 && (
        <p className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-700">
          <span><b className="tabular-nums text-slate-900">{waiting.length}</b> menunggu</span>
          <span className={lateCount ? "font-semibold text-red-700" : undefined}><b className="tabular-nums">{lateCount}</b> lewat deadline</span>
          <span>Sisa ditagih <b className="tabular-nums text-slate-900">{rupiah(remainingTotal)}</b></span>
        </p>
      )}

      {rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <p className="font-semibold text-slate-900">{status === "menunggu" ? "Tidak ada PO yang menunggu pelunasan." : "Belum ada PO."}</p>
          <p className="mt-1 text-sm text-slate-700">PO dibuat dari Input Penjualan dengan Status Pembayaran PO.</p>
        </div>
      ) : (
        <>
          {/* Layar lebar: satu baris per PO supaya banyak PO terlihat sekaligus. */}
          <div className="hidden overflow-hidden rounded-xl border border-slate-200 bg-white xl:block">
            <table className="w-full table-fixed text-sm">
              <colgroup>
                <col />
                <col className="w-56" />
                <col className="w-36" />
                <col className="w-32" />
                <col className="w-44" />
              </colgroup>
              <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold text-slate-700">
                <tr>
                  <th scope="col" className="px-4 py-2.5">Customer</th>
                  <th scope="col" className="px-3 py-2.5">Deadline ambil</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Total · DP</th>
                  <th scope="col" className="px-3 py-2.5 text-right">Sisa</th>
                  <th scope="col" className="px-4 py-2.5 text-right"><span className="sr-only">Aksi</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((row) => {
                  const deadline = deadlineInfo(row.dueDate);
                  const style = URGENCY_STYLE[row.status === "lunas" ? "paid" : deadline.urgency];
                  return (
                    <tr key={row.id} className={deadline.urgency === "late" && row.status !== "lunas" ? "bg-red-50/60" : undefined}>
                      <td className="px-4 py-2.5 align-top">
                        <p className="truncate font-semibold text-slate-900">{row.customerName}{row.source && <span className="ml-2 rounded bg-indigo-100 px-1.5 py-0.5 align-middle text-xs font-bold text-indigo-900">MJ</span>}</p>
                        <p className="truncate text-xs text-slate-700">
                          <span className="font-mono">{row.transactionNumber || "-"}</span> · {row.createdByName}
                        </p>
                        <ItemGlance items={row.summary?.items ?? []} koli={koliBySku} />
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 align-top">
                        <span className="font-medium text-slate-900">{row.dueDate ? formatNotaDate(`${row.dueDate}T12:00:00+07:00`) : "-"}</span>
                        <span className={`ml-2 rounded-full px-2 py-0.5 text-xs font-bold ring-1 ring-inset ${style.badge}`}>{row.status === "lunas" ? "Lunas" : deadline.text}</span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right align-top tabular-nums">
                        <p className="text-slate-900">{rupiah(row.total)}</p>
                        <p className="text-xs text-slate-700">DP {rupiah(row.dp)}</p>
                      </td>
                      <td className={`whitespace-nowrap px-3 py-2.5 text-right align-top font-bold tabular-nums ${row.remaining > 0 ? "text-red-700" : "text-emerald-800"}`}>{rupiah(row.remaining)}</td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right align-top">
                        {row.dpProofUrl && (
                          <a href={row.dpProofUrl} target="_blank" rel="noreferrer" className="mr-3 text-sm font-semibold text-slate-800 underline underline-offset-2 hover:text-slate-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">Bukti DP</a>
                        )}
                        {row.source ? (
                          <span className="text-sm text-slate-700">{row.status === "lunas" ? "Lunas di MJ" : "Dilunasi di MJ"}</span>
                        ) : (
                          <Link href={`/penjualan/${row.id}`} className="inline-flex min-h-9 items-center rounded-lg bg-brand-700 px-3 text-sm font-semibold text-white hover:bg-brand-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">
                            {row.status === "lunas" ? "Lihat" : "Lunasi"}
                          </Link>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* HP dan tablet: kartu ringkas, satu ketukan ke nota. */}
          <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white xl:hidden">
            {rows.map((row) => {
              const deadline = deadlineInfo(row.dueDate);
              const style = URGENCY_STYLE[row.status === "lunas" ? "paid" : deadline.urgency];
              return (
                <li key={row.id} className={`border-l-4 ${style.edge}`}>
                  {row.source ? (
                    <div className="px-4 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <p className="min-w-0 font-semibold text-slate-900 [overflow-wrap:anywhere]">{row.customerName}{row.source && <span className="ml-2 rounded bg-indigo-100 px-1.5 py-0.5 align-middle text-xs font-bold text-indigo-900">MJ</span>}</p>
                      <p className={`shrink-0 font-bold tabular-nums ${row.remaining > 0 ? "text-red-700" : "text-emerald-800"}`}>{rupiah(row.remaining)}</p>
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-3 text-xs text-slate-700">
                      <span className="min-w-0 truncate">
                        Ambil {row.dueDate ? formatNotaDate(`${row.dueDate}T12:00:00+07:00`) : "-"}
                      </span>
                      <span className={`shrink-0 rounded-full px-2 py-0.5 font-bold ring-1 ring-inset ${style.badge}`}>{row.status === "lunas" ? "Lunas" : deadline.text}</span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-700">Total {rupiah(row.total)} · DP {rupiah(row.dp)} · <span className="font-mono">{row.transactionNumber || "-"}</span>{row.source ? " · dilunasi di MJ" : ""}</p>
                    <ItemGlance items={row.summary?.items ?? []} koli={koliBySku} />
                    </div>
                  ) : (
                  <Link href={`/penjualan/${row.id}`} className="block px-4 py-3 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-700 active:bg-slate-50">
                    <div className="flex items-start justify-between gap-3">
                      <p className="min-w-0 font-semibold text-slate-900 [overflow-wrap:anywhere]">{row.customerName}{row.source && <span className="ml-2 rounded bg-indigo-100 px-1.5 py-0.5 align-middle text-xs font-bold text-indigo-900">MJ</span>}</p>
                      <p className={`shrink-0 font-bold tabular-nums ${row.remaining > 0 ? "text-red-700" : "text-emerald-800"}`}>{rupiah(row.remaining)}</p>
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-3 text-xs text-slate-700">
                      <span className="min-w-0 truncate">
                        Ambil {row.dueDate ? formatNotaDate(`${row.dueDate}T12:00:00+07:00`) : "-"}
                      </span>
                      <span className={`shrink-0 rounded-full px-2 py-0.5 font-bold ring-1 ring-inset ${style.badge}`}>{row.status === "lunas" ? "Lunas" : deadline.text}</span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-700">Total {rupiah(row.total)} · DP {rupiah(row.dp)} · <span className="font-mono">{row.transactionNumber || "-"}</span>{row.source ? " · dilunasi di MJ" : ""}</p>
                    <ItemGlance items={row.summary?.items ?? []} koli={koliBySku} />
                  </Link>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
      </>)}
    </AppShell>
  );
}
