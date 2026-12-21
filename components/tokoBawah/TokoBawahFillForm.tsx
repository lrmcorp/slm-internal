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

const quick = "min-h-11 rounded-lg border px-3 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";

/**
 * Isi jumlah yang benar-benar dikirim per barang per customer, lalu foto nota tulisan.
 * Barang yang belum diisi tidak ikut kiriman ini dan tetap menunggu.
 */
export function TokoBawahFillForm({ requests, endpoint, askName = false, allowCancel = false }: { requests: FillRequest[]; endpoint: string; askName?: boolean; allowCancel?: boolean }) {
  const router = useRouter();
  const photoInput = useRef<HTMLInputElement>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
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

  const filled = requests.filter((row) => values[row.id] !== undefined && values[row.id] !== "");
  const invalid = filled.find((row) => {
    const n = Number(values[row.id].replace(",", "."));
    return !Number.isFinite(n) || n < 0 || n > row.requestedQty;
  });

  const set = (id: string, value: string) => setValues((prev) => ({ ...prev, [id]: value }));
  const setGroup = (items: FillRequest[], mode: "semua" | "kosong") => setValues((prev) => ({ ...prev, ...Object.fromEntries(items.map((row) => [row.id, mode === "semua" ? String(row.requestedQty) : "0"])) }));

  async function cancel(row: FillRequest) {
    if (!window.confirm(`Batalkan pesanan ${row.productName} untuk ${row.customerName}?`)) return;
    const response = await fetch(`/api/toko-bawah/requests/${row.id}`, { method: "DELETE" });
    const json = await response.json().catch(() => ({}));
    if (!response.ok || !json.success) setMessage({ tone: "error", text: json.message || "Gagal membatalkan." });
    router.refresh();
  }

  async function pick(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    const small = await shrink(file);
    setPhoto(small);
    setPreview(URL.createObjectURL(small));
  }

  async function submit() {
    if (!filled.length || invalid || !photo) return;
    setBusy(true);
    setMessage(null);
    try {
      const form = new FormData();
      form.set("lines", JSON.stringify(filled.map((row) => ({ requestId: row.id, supplied: Number(values[row.id].replace(",", ".")) }))));
      form.set("photo", photo);
      if (askName) {
        form.set("name", name);
        try { window.localStorage.setItem("toko-bawah-nama", name); } catch { /* tidak wajib */ }
      }
      const response = await fetch(endpoint, { method: "POST", body: form });
      const json = await response.json().catch(() => ({}));
      if (!response.ok || !json.success) throw new Error(json.message || "Kiriman gagal disimpan.");
      setValues({});
      setPhoto(null);
      setPreview(null);
      setMessage({ tone: "ok", text: `Tersimpan: ${filled.length} barang. Nota sedang dicocokkan.` });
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
    <div className="space-y-4">
      <p className="text-sm text-slate-800">Isi jumlah yang dikirim untuk tiap barang. Tulis 0 kalau kosong. Barang yang tidak diisi tetap menunggu.</p>
      <ul className="space-y-3">
        {groups.map((group) => (
          <li key={group.key} className="rounded-xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-2.5">
              <p className="min-w-0 font-semibold text-slate-900 [overflow-wrap:anywhere]">
                {group.customerName}
                {group.transactionNumber && <span className="ml-2 font-mono text-xs font-normal text-slate-700">{group.transactionNumber}</span>}
              </p>
              <div className="flex gap-2">
                <button type="button" onClick={() => setGroup(group.items, "semua")} className={`${quick} border-slate-300 bg-white text-slate-900 hover:bg-slate-50`}>Ada semua</button>
                <button type="button" onClick={() => setGroup(group.items, "kosong")} className={`${quick} border-slate-300 bg-white text-slate-900 hover:bg-slate-50`}>Kosong semua</button>
              </div>
            </div>
            <ul className="divide-y divide-slate-100">
              {group.items.map((row) => {
                const value = values[row.id] ?? "";
                const n = Number(value.replace(",", "."));
                const wrong = value !== "" && (!Number.isFinite(n) || n < 0 || n > row.requestedQty);
                return (
                  <li key={row.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
                    <div className="min-w-0 flex-1 basis-48">
                      <p className="font-medium text-slate-900 [overflow-wrap:anywhere]">{row.productName}</p>
                      <p className="text-xs text-slate-700"><span className="font-mono">{row.productRef}</span> · pesan {qty(row.requestedQty)}{row.unit ? ` ${row.unit}` : ""}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="sr-only" htmlFor={`kirim-${row.id}`}>Jumlah dikirim {row.productName} untuk {row.customerName}</label>
                      <input
                        id={`kirim-${row.id}`}
                        inputMode="decimal"
                        value={value}
                        onChange={(event) => set(row.id, event.target.value)}
                        placeholder="Jumlah"
                        aria-invalid={wrong || undefined}
                        className={`min-h-11 w-24 rounded-lg border bg-white px-3 text-right text-base text-slate-900 placeholder:text-slate-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-700 ${wrong ? "border-red-600" : "border-slate-300"}`}
                      />
                      <span className="w-12 text-sm text-slate-700">{row.unit ?? ""}</span>
                    </div>
                    {allowCancel && (
                      <button type="button" onClick={() => void cancel(row)} className="min-h-11 px-1 text-sm font-semibold text-slate-800 underline underline-offset-2 hover:text-slate-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-700">
                        Batalkan
                      </button>
                    )}
                    {wrong && <p className="basis-full text-xs text-red-700">Maksimal {qty(row.requestedQty)}.</p>}
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>

      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        {askName && (
          <div>
            <label htmlFor="toko-bawah-nama" className="text-sm font-semibold text-slate-900">Nama yang mengisi</label>
            <input id="toko-bawah-nama" value={name} onChange={(event) => setName(event.target.value)} maxLength={60} className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-700" />
          </div>
        )}
        <div>
          <p className="text-sm font-semibold text-slate-900">Foto nota tulisan</p>
          <input ref={photoInput} type="file" accept="image/*" capture="environment" className="sr-only" id="foto-nota-bawah" onChange={(event) => { void pick(event.target.files); event.target.value = ""; }} />
          <div className="mt-1 flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {preview && <img src={preview} alt="Foto nota" className="h-16 w-16 rounded-lg border border-slate-200 object-cover" />}
            <label htmlFor="foto-nota-bawah" className={`${quick} inline-flex cursor-pointer items-center border-slate-300 bg-white text-slate-900 hover:bg-slate-50`}>
              {photo ? "Ganti foto" : "Foto nota"}
            </label>
          </div>
        </div>
        <button
          type="button"
          disabled={busy || !filled.length || Boolean(invalid) || !photo || (askName && !name.trim())}
          onClick={submit}
          className="min-h-12 w-full rounded-xl bg-brand-700 px-4 text-base font-semibold text-white hover:bg-brand-800 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {busy ? "Menyimpan…" : filled.length ? `Kirim ${filled.length} barang` : "Isi jumlah dulu"}
        </button>
        {!photo && filled.length > 0 && <p className="text-xs text-slate-700">Foto nota wajib sebelum dikirim.</p>}
        {message && <p role={message.tone === "error" ? "alert" : "status"} className={`text-sm ${message.tone === "error" ? "text-red-700" : "text-emerald-800"}`}>{message.text}</p>}
      </div>
    </div>
  );
}
