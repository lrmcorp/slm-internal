"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

type Suggestion = { id: string; label: string; detail: string; score: number };
type SaleOption = { id: string; transactionNumber: string | null; customerName: string; saleDate: string; items: { code: string; name: string | null; quantity: number }[] };

const qty = (value: number) => value.toLocaleString("id-ID", { maximumFractionDigits: 2 });
const day = (value: string) => new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", timeZone: "Asia/Jakarta" }).format(new Date(`${value}T12:00:00+07:00`));

/** Pilih penjualan untuk surat jalan: dari saran, dari daftar penjualan, atau tandai penjualannya belum dibuat. */
export function SuratJalanMatchActions({ id, suggestions = [], matched = false, waiting = false }: { id: string; suggestions?: Suggestion[]; matched?: boolean; waiting?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<SaleOption[] | null>(null);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(async () => {
      const response = await fetch(`/api/surat-jalan/penjualan?sj=${encodeURIComponent(id)}&q=${encodeURIComponent(query)}`).catch(() => null);
      const body = await response?.json().catch(() => null);
      setOptions(body?.success ? body.data : []);
    }, 250);
    return () => clearTimeout(timer);
  }, [open, query, id]);

  async function save(body: { saleId?: string | null; waiting?: boolean }) {
    setBusy(true);
    setError(null);
    const response = await fetch(`/api/surat-jalan/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const data = await response?.json().catch(() => null);
    setBusy(false);
    if (!response?.ok || !data?.success) return setError(data?.message || "Gagal menyimpan.");
    setOpen(false);
    router.refresh();
  }

  const button = "inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-60";
  const choice = `${button} w-full flex-col !items-start border border-slate-300 bg-white py-1.5 text-left text-slate-900 hover:bg-slate-50`;

  if (matched) {
    return (
      <button type="button" disabled={busy} onClick={() => save({ saleId: null })} className={`${button} text-slate-800 underline underline-offset-2 hover:text-slate-950`}>
        Bukan nota ini
      </button>
    );
  }
  return (
    <div className="mt-2 space-y-2">
      {suggestions.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2">
          {suggestions.map((s) => (
            <button key={s.id} type="button" disabled={busy} onClick={() => save({ saleId: s.id })} className={choice}>
              <span>{s.label}</span>
              <span className="text-xs font-normal text-slate-700">{s.detail} · {Math.round(s.score * 100)}% mirip</span>
            </button>
          ))}
        </div>
      )}

      {open ? (
        <div className="rounded-lg border border-slate-300 bg-slate-50 p-2">
          <label className="sr-only" htmlFor={`cari-${id}`}>Cari penjualan</label>
          <input
            id={`cari-${id}`}
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Cari customer, no. nota, atau barang"
            className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-700"
          />
          <ul className="mt-2 max-h-72 space-y-1.5 overflow-y-auto">
            {options === null && <li className="px-1 text-sm text-slate-700">Memuat penjualan…</li>}
            {options?.length === 0 && <li className="px-1 text-sm text-slate-700">Tidak ada penjualan 7 hari terakhir yang cocok dengan pencarian.</li>}
            {options?.map((sale) => (
              <li key={sale.id}>
                <button type="button" disabled={busy} onClick={() => save({ saleId: sale.id })} className={choice}>
                  <span>{sale.customerName} · {sale.items.map((item) => `${[item.code, item.name].filter(Boolean).join(" ")} ${qty(item.quantity)}`).join(", ")}</span>
                  <span className="text-xs font-normal text-slate-700">Nota {sale.transactionNumber || "-"}, {day(sale.saleDate)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => setOpen(true)} className={`${button} bg-brand-700 text-white hover:bg-brand-800`}>
            Pilih nota penjualan
          </button>
          {!waiting && (
            <button type="button" disabled={busy} onClick={() => save({ waiting: true })} className={`${button} border border-slate-300 bg-white text-slate-900 hover:bg-slate-50`}>
              Penjualan belum dibuat
            </button>
          )}
        </div>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  );
}
