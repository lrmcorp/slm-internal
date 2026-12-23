import Link from "next/link";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { getCurrentUser } from "@/lib/auth/session";
import { hasRole } from "@/lib/auth/roles";
import { listShipmentHistory, type HistoryRow, type HistoryStatus } from "@/lib/tokoBawah/store";

export const dynamic = "force-dynamic";

const ZONE = "Asia/Jakarta";
const qty = (value: number) => value.toLocaleString("id-ID", { maximumFractionDigits: 2 });
const rupiah = (value: number) => `Rp ${Math.round(value).toLocaleString("id-ID")}`;
const clock = (value: string) => new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: ZONE }).format(new Date(value));
const dayKey = (value: string | Date) => new Intl.DateTimeFormat("en-CA", { timeZone: ZONE }).format(new Date(value));
const dayLabel = (key: string) => new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${key}T00:00:00Z`));
const focus = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";

const STATUS: Record<HistoryStatus, { label: string; badge: string; edge: string }> = {
  belum_invoice: { label: "Belum diinvoice", badge: "bg-amber-100 text-amber-900 ring-amber-300", edge: "border-l-amber-500" },
  perlu_cek: { label: "Invoice perlu dicek", badge: "bg-red-100 text-red-800 ring-red-300", edge: "border-l-red-600" },
  selesai: { label: "Selesai", badge: "bg-emerald-100 text-emerald-900 ring-emerald-300", edge: "border-l-emerald-600" }
};
const FILTERS: Array<{ key: "" | HistoryStatus; label: string }> = [
  { key: "", label: "Semua" },
  { key: "belum_invoice", label: "Belum diinvoice" },
  { key: "perlu_cek", label: "Perlu dicek" },
  { key: "selesai", label: "Selesai" }
];

/** Bawaan: 30 hari terakhir sampai hari ini (WIB). */
function defaultRange() {
  const now = new Date();
  return { to: dayKey(now), from: dayKey(new Date(now.getTime() - 29 * 86_400_000)) };
}

/** Jumlah barang per satuan, mis. "12 Lusin · 3 Pcs". */
function unitTotals(rows: HistoryRow[]) {
  const totals = new Map<string, number>();
  for (const row of rows) for (const r of row.requests) totals.set(r.unit || "", (totals.get(r.unit || "") ?? 0) + r.suppliedQty);
  return Array.from(totals.entries()).filter(([, n]) => n > 0).map(([unit, n]) => `${qty(n)}${unit ? ` ${unit}` : ""}`).join(" · ") || "0 barang";
}

function Summary({ rows }: { rows: HistoryRow[] }) {
  const count = (s: HistoryStatus) => rows.filter((r) => r.status === s).length;
  const open = count("belum_invoice") + count("perlu_cek");
  return (
    <span className="text-sm text-slate-800">
      {rows.length} surat jalan · {unitTotals(rows)} · <b className="text-slate-900">{rupiah(rows.reduce((s, r) => s + r.value, 0))}</b>
      {open > 0 && (
        <span className="block text-xs text-slate-700">
          {count("selesai")} selesai{count("belum_invoice") ? ` · ${count("belum_invoice")} belum diinvoice` : ""}{count("perlu_cek") ? ` · ${count("perlu_cek")} perlu dicek` : ""}
        </span>
      )}
    </span>
  );
}

function Card({ row }: { row: HistoryRow }) {
  const style = STATUS[row.status];
  const customers = Array.from(new Set(row.requests.map((r) => r.customerName)));
  return (
    <li className={`border-l-4 bg-white px-4 py-3 ${style.edge}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-bold ring-1 ring-inset ${style.badge}`}>{style.label}</span>
          <p className="mt-1 font-semibold leading-snug text-slate-900 [overflow-wrap:anywhere]">{customers.join(", ")}</p>
          <p className="mt-0.5 text-xs text-slate-700">
            Surat jalan {clock(row.createdAt)} · <a href={row.photoUrl} target="_blank" rel="noreferrer" className={`font-semibold underline underline-offset-2 ${focus}`}>foto</a>
            {row.invoice && (
              <> · Invoice {row.invoice.invoiceNumber ? <span className="font-mono">{row.invoice.invoiceNumber} </span> : null}{clock(row.invoice.createdAt)} · <a href={row.invoice.photoUrl} target="_blank" rel="noreferrer" className={`font-semibold underline underline-offset-2 ${focus}`}>foto invoice</a></>
            )}
          </p>
        </div>
        <p className="shrink-0 text-right font-semibold tabular-nums text-slate-900">{rupiah(row.value)}</p>
      </div>
      <ul className="mt-2 divide-y divide-slate-100 rounded-lg bg-slate-50 text-sm">
        {row.requests.map((r) => (
          <li key={r.id} className="flex items-start justify-between gap-3 px-3 py-2">
            <div className="min-w-0">
              <p className="text-slate-900 [overflow-wrap:anywhere]">{r.customerName} · {r.productName}</p>
              <p className="text-xs text-slate-700">
                {r.salesRecordId
                  ? <Link href={`/penjualan/${r.salesRecordId}`} className={`underline underline-offset-2 hover:text-slate-950 ${focus}`}>{r.transactionNumber || "Draft"}</Link>
                  : <span>PR {r.transactionNumber}{r.receivedAt ? " · diterima ke stok" : ""}</span>} · <span className="font-mono">{r.productRef}</span>
              </p>
            </div>
            <span className={`shrink-0 text-right tabular-nums ${r.suppliedQty < r.requestedQty ? "font-semibold text-red-800" : "text-slate-800"}`}>
              {qty(r.suppliedQty)}/{qty(r.requestedQty)} {r.unit}
              {r.salesRecordId && <span className="block text-xs font-normal text-slate-700">{rupiah(r.value)}</span>}
            </span>
          </li>
        ))}
      </ul>
    </li>
  );
}

export default async function TokoBawahRiwayatPage({ searchParams }: { searchParams?: Promise<{ dari?: string; sampai?: string; status?: string }> }) {
  const user = await getCurrentUser();
  if (!hasRole(user, "OWNER")) redirect("/penjualan/toko-bawah");
  const params = (await searchParams) ?? {};
  const valid = (value?: string) => (value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined);
  const range = defaultRange();
  const to = valid(params.sampai) ?? range.to;
  const from = valid(params.dari) ?? range.from;
  const status = FILTERS.some((f) => f.key && f.key === params.status) ? (params.status as HistoryStatus) : undefined;
  const rows = await listShipmentHistory({
    from: new Date(`${from}T00:00:00+07:00`),
    to: new Date(new Date(`${to}T00:00:00+07:00`).getTime() + 86_400_000),
    status
  });
  const days = new Map<string, HistoryRow[]>();
  for (const row of rows) {
    const key = dayKey(row.createdAt);
    days.set(key, [...(days.get(key) ?? []), row]);
  }
  const query = (next: string) => `?${new URLSearchParams({ dari: from, sampai: to, ...(next ? { status: next } : {}) }).toString()}`;

  return (
    <AppShell>
      <header className="mb-4">
        <h2 className="text-xl font-bold text-slate-900">Toko Bawah</h2>
        <nav aria-label="Bagian toko bawah" className="mt-3 grid max-w-sm grid-cols-2 gap-1 rounded-xl bg-slate-200/70 p-1">
          <Link href="/penjualan/toko-bawah" className={`flex min-h-11 items-center justify-center rounded-lg text-sm font-semibold text-slate-800 hover:text-slate-950 ${focus}`}>Proses</Link>
          <span aria-current="page" className="flex min-h-11 items-center justify-center rounded-lg bg-white text-sm font-semibold text-slate-900 shadow-sm">Riwayat</span>
        </nav>
      </header>

      <form className="mb-3 flex flex-wrap items-end gap-2" method="get">
        <label className="text-sm text-slate-800">Dari<input type="date" name="dari" defaultValue={from} className={`mt-1 block min-h-11 rounded-lg border border-slate-300 bg-white px-3 ${focus}`} /></label>
        <label className="text-sm text-slate-800">Sampai<input type="date" name="sampai" defaultValue={to} className={`mt-1 block min-h-11 rounded-lg border border-slate-300 bg-white px-3 ${focus}`} /></label>
        {status && <input type="hidden" name="status" value={status} />}
        <button className={`min-h-11 rounded-lg bg-brand-700 px-4 text-sm font-semibold text-white hover:bg-brand-800 ${focus}`}>Tampilkan</button>
      </form>

      <nav aria-label="Status" className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
        {FILTERS.map((f) => {
          const on = (status ?? "") === f.key;
          return (
            <Link key={f.key || "semua"} href={query(f.key)} aria-current={on ? "page" : undefined}
              className={`flex min-h-11 shrink-0 items-center rounded-full border px-4 text-sm font-semibold ${on ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300 bg-white text-slate-900 hover:bg-slate-50"} ${focus}`}>
              {f.label}
            </Link>
          );
        })}
      </nav>

      <section aria-label="Total periode" className="mb-5 rounded-xl border border-slate-200 bg-white px-4 py-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-700">Total {from === to ? dayLabel(from) : `${dayLabel(from)} – ${dayLabel(to)}`}</p>
        <div className="mt-1"><Summary rows={rows} /></div>
        <p className="mt-1 text-xs text-slate-700">Nilai dihitung dari harga di nota penjualan × jumlah yang dikirim toko bawah.</p>
      </section>

      {rows.length === 0 ? (
        <p className="rounded-xl border border-slate-200 bg-white px-4 py-6 text-center text-slate-800">Tidak ada surat jalan di periode ini.</p>
      ) : (
        <div className="space-y-6">
          {Array.from(days.entries()).map(([key, list]) => (
            <section key={key} aria-labelledby={`hari-${key}`}>
              <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3">
                <h3 id={`hari-${key}`} className="text-base font-semibold text-slate-900">{dayLabel(key)}</h3>
                <Summary rows={list} />
              </div>
              <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200">
                {list.map((row) => <Card key={row.id} row={row} />)}
              </ul>
            </section>
          ))}
        </div>
      )}
    </AppShell>
  );
}
