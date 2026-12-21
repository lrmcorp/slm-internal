"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";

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

async function shrink(file: File): Promise<File> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    return blob ? new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }) : file;
  } catch {
    return file;
  }
}

const focus = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";
const step = `flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-xl font-semibold text-slate-900 hover:bg-slate-50 disabled:border-slate-200 disabled:text-slate-400 ${focus}`;

/**
 * Semua barang dianggap ada. Kalau kurang, tekan − di barang itu.
 * Satu tombol: kamera terbuka, foto nota, langsung terkirim.
 */
export function TokoBawahFillForm({ requests, endpoint, askName = false, allowCancel = false }: { requests: FillRequest[]; endpoint: string; askName?: boolean; allowCancel?: boolean }) {
  const router = useRouter();
  const photoInput = useRef<HTMLInputElement>(null);
  const [values, setValues] = useState<Record<string, number>>({});
  const [skipped, setSkipped] = useState<Record<string, boolean>>({});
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
  const lines = groups.filter((group) => !skipped[group.key]).flatMap((group) => group.items);
  const shortCount = lines.filter((row) => supplied(row) < row.requestedQty).length;

  const change = (row: FillRequest, delta: number) =>
    setValues((prev) => ({ ...prev, [row.id]: Math.min(row.requestedQty, Math.max(0, Math.round(((prev[row.id] ?? row.requestedQty) + delta) * 100) / 100)) }));

  async function cancel(row: FillRequest) {
    if (!window.confirm(`Batalkan pesanan ${row.productName} untuk ${row.customerName}?`)) return;
    const response = await fetch(`/api/toko-bawah/requests/${row.id}`, { method: "DELETE" });
    const json = await response.json().catch(() => ({}));
    if (!response.ok || !json.success) setMessage({ tone: "error", text: json.message || "Gagal membatalkan." });
    router.refresh();
  }

  async function sendWithPhoto(files: FileList | null) {
    const file = files?.[0];
    if (!file || !lines.length) return;
    setBusy(true);
    setMessage(null);
    try {
      const form = new FormData();
      form.set("lines", JSON.stringify(lines.map((row) => ({ requestId: row.id, supplied: supplied(row) }))));
      form.set("photo", await shrink(file));
      if (askName) {
        form.set("name", name.trim());
        try { window.localStorage.setItem("toko-bawah-nama", name.trim()); } catch { /* tidak wajib */ }
      }
      const response = await fetch(endpoint, { method: "POST", body: form });
      const json = await response.json().catch(() => ({}));
      if (!response.ok || !json.success) throw new Error(json.message || "Kiriman gagal disimpan.");
      setValues({});
      setSkipped({});
      setMessage({ tone: "ok", text: `Terkirim: ${lines.length} barang. Nota sedang dicocokkan.` });
      router.refresh();
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? error.message : "Kiriman gagal disimpan." });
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
      <p className="mb-3 text-sm text-slate-800">Semua barang dianggap ada. Kalau kurang atau kosong, tekan <b>−</b> di barang itu.</p>

      <ul className="space-y-3">
        {groups.map((group) => {
          const off = Boolean(skipped[group.key]);
          return (
            <li key={group.key} className={`overflow-hidden rounded-xl border bg-white ${off ? "border-dashed border-slate-400" : "border-slate-200"}`}>
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 py-1 pl-4 pr-2">
                <p className="min-w-0 font-semibold text-slate-900 [overflow-wrap:anywhere]">
                  {group.customerName}
                  {group.transactionNumber && <span className="ml-2 font-mono text-xs font-normal text-slate-700">{group.transactionNumber}</span>}
                </p>
                <button
                  type="button"
                  aria-pressed={off}
                  onClick={() => setSkipped((prev) => ({ ...prev, [group.key]: !off }))}
                  className={`min-h-11 shrink-0 rounded-lg px-2 text-sm font-semibold underline underline-offset-2 ${off ? "text-brand-800" : "text-slate-800"} ${focus}`}
                >
                  {off ? "Ikutkan" : "Belum dikirim"}
                </button>
              </div>
              {off ? (
                <p className="px-4 py-3 text-sm text-slate-700">Tidak ikut kiriman ini. Tetap menunggu.</p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {group.items.map((row) => {
                    const value = supplied(row);
                    const short = value < row.requestedQty;
                    return (
                      <li key={row.id} className="flex items-center gap-3 py-2 pl-4 pr-2">
                        <div className="min-w-0 flex-1">
                          <p className="font-medium leading-snug text-slate-900 [overflow-wrap:anywhere]">{row.productName}</p>
                          <p className="text-xs text-slate-700">
                            <span className="font-mono">{row.productRef}</span> · pesan {qty(row.requestedQty)}{row.unit ? ` ${row.unit}` : ""}
                            {short && <span className={`font-semibold ${value === 0 ? "text-red-700" : "text-amber-800"}`}> · {value === 0 ? "kosong" : `kurang ${qty(row.requestedQty - value)}`}</span>}
                          </p>
                          {allowCancel && (
                            <button type="button" onClick={() => void cancel(row)} className={`mt-0.5 text-xs font-semibold text-slate-800 underline underline-offset-2 ${focus}`}>Batalkan pesanan</button>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-1" role="group" aria-label={`Jumlah ${row.productName} untuk ${row.customerName}`}>
                          <button type="button" className={step} disabled={value <= 0} onClick={() => change(row, -1)} aria-label={`Kurangi ${row.productName}`}>−</button>
                          <output aria-live="polite" className={`min-w-10 text-center text-lg font-bold tabular-nums ${value === 0 ? "text-red-700" : short ? "text-amber-800" : "text-slate-900"}`}>{qty(value)}</output>
                          <button type="button" className={step} disabled={!short} onClick={() => change(row, 1)} aria-label={`Tambah ${row.productName}`}>+</button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
      </ul>

      {askName && (
        <div className="mt-4">
          <label htmlFor="toko-bawah-nama" className="text-sm text-slate-800">Nama pengisi (boleh kosong)</label>
          <input id="toko-bawah-nama" value={name} onChange={(event) => setName(event.target.value)} maxLength={60} autoComplete="name" className={`mt-1 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900 ${focus}`} />
        </div>
      )}

      <div className="sticky bottom-0 z-20 -mx-4 mt-4 border-t border-slate-200 bg-white/95 px-4 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] pt-3 shadow-[0_-4px_12px_rgba(15,23,42,0.06)] backdrop-blur sm:mx-0 sm:rounded-xl sm:border">
        <div>
          {message && <p role={message.tone === "error" ? "alert" : "status"} className={`mb-2 text-sm font-medium ${message.tone === "error" ? "text-red-700" : "text-emerald-800"}`}>{message.text}</p>}
          <input ref={photoInput} type="file" accept="image/*" capture="environment" className="sr-only" id="foto-nota-bawah" tabIndex={-1} aria-hidden="true" onChange={(event) => { void sendWithPhoto(event.target.files); event.target.value = ""; }} />
          <button
            type="button"
            disabled={busy || !lines.length}
            onClick={() => photoInput.current?.click()}
            className={`min-h-14 w-full rounded-xl bg-brand-700 px-4 text-base font-bold text-white hover:bg-brand-800 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-700 ${focus}`}
          >
            {busy ? "Mengirim…" : lines.length ? `Foto nota & kirim · ${lines.length} barang` : "Tidak ada yang dikirim"}
          </button>
          {lines.length > 0 && !busy && (
            <p className="mt-1 text-center text-xs text-slate-700">{shortCount ? `${shortCount} barang kurang dari pesanan` : "Semua barang lengkap"}</p>
          )}
        </div>
      </div>
    </div>
  );
}
