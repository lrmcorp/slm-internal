"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { focusRing, shrinkPhoto } from "@/components/tokoBawah/photo";
import { PhotoSubmitBar } from "@/components/tokoBawah/PhotoSubmitBar";

export type FillRequest = {
  id: string;
  transactionNumber: string | null;
  customerName: string;
  productRef: string;
  productName: string;
  unit: string | null;
  requestedQty: number;
};

const qty = (value: number) => value.toLocaleString("id-ID", { maximumFractionDigits: 2 });
const step = `flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-xl font-semibold text-slate-900 hover:bg-slate-50 disabled:border-slate-200 disabled:text-slate-400 ${focusRing}`;
const box = "h-5 w-5 shrink-0 rounded border-slate-400 accent-brand-700";

/**
 * Surat jalan: centang barang yang dikirim (boleh beberapa customer), kurangi jumlah kalau perlu,
 * lalu satu tombol untuk foto surat jalan dan kirim. Barang yang tidak dicentang tetap menunggu.
 */
export function TokoBawahFillForm({ requests, endpoint, askName = false, allowCancel = false, allowDismiss = false }: { requests: FillRequest[]; endpoint: string; askName?: boolean; allowCancel?: boolean; allowDismiss?: boolean }) {
  const router = useRouter();
  // Halaman yang dibiarkan terbuka di HP ikut diperbarui: saat dibuka lagi dan tiap 1 menit. Centangan tidak hilang.
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === "visible") router.refresh(); };
    document.addEventListener("visibilitychange", refresh);
    const timer = window.setInterval(refresh, 60_000);
    return () => { document.removeEventListener("visibilitychange", refresh); window.clearInterval(timer); };
  }, [router]);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [values, setValues] = useState<Record<string, number>>({});
  const [name, setName] = useState(() => {
    if (!askName || typeof window === "undefined") return "";
    try { return window.localStorage.getItem("toko-bawah-nama") ?? ""; } catch { return ""; }
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const groups = useMemo(() => {
    const map = new Map<string, { key: string; customerName: string; transactionNumber: string | null; items: FillRequest[] }>();
    for (const row of requests) {
      const key = `${row.transactionNumber ?? row.id}|${row.customerName}`;
      const group = map.get(key) ?? { key, customerName: row.customerName, transactionNumber: row.transactionNumber, items: [] };
      group.items.push(row);
      map.set(key, group);
    }
    return Array.from(map.values());
  }, [requests]);

  const supplied = (row: FillRequest) => values[row.id] ?? row.requestedQty;
  const lines = requests.filter((row) => checked[row.id]);
  const shortCount = lines.filter((row) => supplied(row) < row.requestedQty).length;
  const allChecked = lines.length === requests.length;

  const setMany = (items: FillRequest[], on: boolean) => setChecked((prev) => ({ ...prev, ...Object.fromEntries(items.map((row) => [row.id, on])) }));
  const change = (row: FillRequest, delta: number) =>
    setValues((prev) => ({ ...prev, [row.id]: Math.min(row.requestedQty, Math.max(0, Math.round(((prev[row.id] ?? row.requestedQty) + delta) * 100) / 100)) }));

  async function cancel(row: FillRequest) {
    if (!window.confirm(`Batalkan pesanan ${row.productName} untuk ${row.customerName}?`)) return;
    const response = await fetch(`/api/toko-bawah/requests/${row.id}`, { method: "DELETE" });
    const json = await response.json().catch(() => ({}));
    if (!response.ok || !json.success) setMessage({ tone: "error", text: json.message || "Gagal membatalkan." });
    router.refresh();
  }

  async function dismiss(items: FillRequest[], label: string) {
    if (!window.confirm(`${label} bukan pesanan toko bawah? Barangnya hilang dari daftar ini. Stok dan nota penjualan tidak berubah.`)) return;
    const response = await fetch("/api/toko-bawah/requests/dismiss", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: items.map((row) => row.id) })
    });
    const json = await response.json().catch(() => ({}));
    setMessage(!response.ok || !json.success
      ? { tone: "error", text: json.message || "Gagal menghapus dari daftar." }
      : { tone: "ok", text: `${label} dihapus dari daftar toko bawah.` });
    setMany(items, false);
    router.refresh();
  }

  async function send(file: File) {
    if (!lines.length) return;
    setBusy(true);
    setMessage(null);
    try {
      const form = new FormData();
      form.set("lines", JSON.stringify(lines.map((row) => ({ requestId: row.id, supplied: supplied(row) }))));
      form.set("photo", await shrinkPhoto(file));
      if (askName) {
        form.set("name", name.trim());
        try { window.localStorage.setItem("toko-bawah-nama", name.trim()); } catch { /* tidak wajib */ }
      }
      const response = await fetch(endpoint, { method: "POST", body: form });
      const json = await response.json().catch(() => ({}));
      if (!response.ok || !json.success) throw new Error(json.message || "Surat jalan gagal disimpan.");
      setChecked({});
      setValues({});
      setMessage({ tone: "ok", text: `Surat jalan tersimpan: ${lines.length} barang.` });
      router.refresh();
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? error.message : "Surat jalan gagal disimpan." });
    } finally {
      setBusy(false);
    }
  }

  if (!requests.length) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white px-4 py-6 text-center">
        <p className="font-semibold text-slate-900">Tidak ada pesanan yang menunggu.</p>
        {message?.tone === "ok" && <p role="status" className="mt-1 text-sm text-emerald-800">{message.text}</p>}
      </div>
    );
  }

  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-sm text-slate-800">Centang barang yang masuk surat jalan ini. Kalau jumlahnya kurang, tekan <b>−</b>.</p>
        <button type="button" onClick={() => setMany(requests, !allChecked)} className={`min-h-11 shrink-0 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-900 hover:bg-slate-50 ${focusRing}`}>
          {allChecked ? "Hapus centang" : "Centang semua"}
        </button>
      </div>

      <ul className="space-y-3">
        {groups.map((group) => {
          const count = group.items.filter((row) => checked[row.id]).length;
          const groupId = `grup-${group.key.replace(/[^a-zA-Z0-9]/g, "-")}`;
          return (
            <li key={group.key} className={`overflow-hidden rounded-xl border bg-white ${count ? "border-brand-700" : "border-slate-200"}`}>
              <label htmlFor={groupId} className="flex min-h-12 cursor-pointer items-center gap-3 border-b border-slate-100 bg-slate-50 px-4 py-2">
                <input
                  id={groupId}
                  type="checkbox"
                  className={box}
                  checked={count === group.items.length}
                  ref={(el) => { if (el) el.indeterminate = count > 0 && count < group.items.length; }}
                  onChange={(event) => setMany(group.items, event.target.checked)}
                />
                <span className="min-w-0 flex-1 font-semibold text-slate-900 [overflow-wrap:anywhere]">
                  {group.customerName}
                  {group.transactionNumber && <span className="ml-2 font-mono text-xs font-normal text-slate-700">{group.transactionNumber}</span>}
                </span>
                {allowDismiss && group.items.length > 1 && (
                  <button
                    type="button"
                    onClick={(event) => { event.preventDefault(); void dismiss(group.items, `Semua barang ${group.customerName}`); }}
                    className={`min-h-11 shrink-0 px-2 text-xs font-semibold text-slate-800 underline underline-offset-2 ${focusRing}`}
                  >
                    Tidak perlu semua
                  </button>
                )}
              </label>
              <ul className="divide-y divide-slate-100">
                {group.items.map((row) => {
                  const on = Boolean(checked[row.id]);
                  const value = supplied(row);
                  const short = value < row.requestedQty;
                  return (
                    <li key={row.id} className="flex items-center gap-2 py-1.5 pl-4 pr-2">
                      <label htmlFor={`pilih-${row.id}`} className="flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-3">
                        <input id={`pilih-${row.id}`} type="checkbox" className={box} checked={on} onChange={(event) => setMany([row], event.target.checked)} />
                        <span className="min-w-0">
                          <span className="block font-medium leading-snug text-slate-900 [overflow-wrap:anywhere]">{row.productName}</span>
                          <span className="block text-xs text-slate-700">
                            <span className="font-mono">{row.productRef}</span> · pesan {qty(row.requestedQty)}{row.unit ? ` ${row.unit}` : ""}
                            {on && short && <span className={`font-semibold ${value === 0 ? "text-red-700" : "text-amber-800"}`}> · {value === 0 ? "kosong" : `kurang ${qty(row.requestedQty - value)}`}</span>}
                          </span>
                        </span>
                      </label>
                      {on ? (
                        <div className="flex shrink-0 items-center gap-1" role="group" aria-label={`Jumlah ${row.productName} untuk ${row.customerName}`}>
                          <button type="button" className={step} disabled={value <= 0} onClick={() => change(row, -1)} aria-label={`Kurangi ${row.productName}`}>−</button>
                          <output aria-live="polite" className={`min-w-10 text-center text-lg font-bold tabular-nums ${value === 0 ? "text-red-700" : short ? "text-amber-800" : "text-slate-900"}`}>{qty(value)}</output>
                          <button type="button" className={step} disabled={!short} onClick={() => change(row, 1)} aria-label={`Tambah ${row.productName}`}>+</button>
                        </div>
                      ) : allowDismiss ? (
                        <button type="button" onClick={() => void dismiss([row], `${row.productName} untuk ${row.customerName}`)} className={`min-h-11 shrink-0 px-2 text-xs font-semibold text-slate-800 underline underline-offset-2 ${focusRing}`}>Tidak perlu</button>
                      ) : allowCancel ? (
                        <button type="button" onClick={() => void cancel(row)} className={`min-h-11 shrink-0 px-2 text-xs font-semibold text-slate-800 underline underline-offset-2 ${focusRing}`}>Batalkan</button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </li>
          );
        })}
      </ul>

      {askName && (
        <div className="mt-4">
          <label htmlFor="toko-bawah-nama" className="text-sm text-slate-800">Nama pengisi (boleh kosong)</label>
          <input id="toko-bawah-nama" value={name} onChange={(event) => setName(event.target.value)} maxLength={60} autoComplete="name" className={`mt-1 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900 ${focusRing}`} />
        </div>
      )}

      <PhotoSubmitBar
        id="foto-surat-jalan"
        busy={busy}
        disabled={!lines.length}
        label={`Foto surat jalan & kirim · ${lines.length} barang`}
        idleLabel="Centang barang dulu"
        hint={lines.length ? (shortCount ? `${shortCount} barang kurang dari pesanan` : "Semua barang yang dicentang lengkap") : null}
        message={message}
        onPhoto={(file) => void send(file)}
      />
    </div>
  );
}
