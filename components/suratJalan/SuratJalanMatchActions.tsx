"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type Suggestion = { id: string; label: string; detail: string; score: number };

/** Pilih penjualan yang cocok, isi nomor nota manual, atau lepas pasangan. */
export function SuratJalanMatchActions({ id, suggestions = [], matched = false }: { id: string; suggestions?: Suggestion[]; matched?: boolean }) {
  const router = useRouter();
  const [nota, setNota] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(body: { saleId?: string | null; transactionNumber?: string }) {
    setBusy(true);
    setError(null);
    const response = await fetch(`/api/surat-jalan/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const data = await response?.json().catch(() => null);
    setBusy(false);
    if (!response?.ok || !data?.success) return setError(data?.message || "Gagal menyimpan.");
    router.refresh();
  }

  const button = "inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-60";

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
        <div className="flex flex-wrap gap-2">
          {suggestions.map((s) => (
            <button key={s.id} type="button" disabled={busy} onClick={() => save({ saleId: s.id })} className={`${button} flex-col !items-start border border-slate-300 bg-white py-1.5 text-left text-slate-900 hover:bg-slate-50`}>
              <span>{s.label}</span>
              <span className="text-xs font-normal text-slate-700">{s.detail} · {Math.round(s.score * 100)}% mirip</span>
            </button>
          ))}
        </div>
      )}
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (nota.trim()) save({ transactionNumber: nota.trim() });
        }}
      >
        <label className="sr-only" htmlFor={`nota-${id}`}>Nomor nota penjualan</label>
        <input id={`nota-${id}`} value={nota} onChange={(event) => setNota(event.target.value)} placeholder="No. nota penjualan" className="min-h-11 w-full min-w-0 rounded-lg border border-slate-300 px-3 text-sm text-slate-900 placeholder:text-slate-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-700 sm:w-56" />
        <button type="submit" disabled={busy || !nota.trim()} className={`${button} shrink-0 bg-brand-700 text-white hover:bg-brand-800`}>Pasangkan</button>
      </form>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  );
}
