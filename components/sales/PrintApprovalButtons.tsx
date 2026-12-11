"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/** Admin: minta izin cetak nota lama. */
export function RequestPrintButton({ saleId, pending }: { saleId: string; pending: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(pending ? "Menunggu persetujuan Owner." : null);
  async function request() {
    setBusy(true);
    try {
      const res = await fetch(`/api/sales/${encodeURIComponent(saleId)}/print-request`, { method: "POST" });
      const json = await res.json().catch(() => null) as { success?: boolean; message?: string; data?: { needed?: boolean } } | null;
      if (!json?.success) return setMessage(json?.message || "Permintaan gagal dikirim.");
      if (json.data?.needed === false) return router.push(`/print/sales/${encodeURIComponent(saleId)}/continuous`);
      setMessage("Permintaan terkirim. Menunggu persetujuan Owner.");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      <button type="button" onClick={request} disabled={busy || Boolean(message)} className="inline-flex min-h-11 items-center rounded-lg bg-brand-700 px-4 text-sm font-semibold text-white hover:bg-brand-800 disabled:opacity-60">
        {busy ? "Mengirim..." : "Minta izin cetak"}
      </button>
      {message && <p role="status" className="mt-2 text-sm text-slate-700">{message}</p>}
    </div>
  );
}

/** Owner: setujui atau tolak izin cetak. */
export function DecidePrintButtons({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function decide(action: "approve" | "reject") {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/print-approvals/${encodeURIComponent(id)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });
      const json = await res.json().catch(() => null) as { success?: boolean; message?: string } | null;
      if (!json?.success) return setError(json?.message || "Gagal menyimpan keputusan.");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" disabled={busy} onClick={() => decide("approve")} className="inline-flex min-h-11 items-center rounded-lg bg-brand-700 px-4 text-sm font-semibold text-white hover:bg-brand-800 disabled:opacity-60">Setujui</button>
      <button type="button" disabled={busy} onClick={() => decide("reject")} className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60">Tolak</button>
      {error && <p role="alert" className="w-full text-sm text-red-700">{error}</p>}
    </div>
  );
}
