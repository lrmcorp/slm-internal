"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { shrinkPhoto } from "@/components/tokoBawah/photo";
import { PhotoSubmitBar } from "@/components/tokoBawah/PhotoSubmitBar";

export type InvoiceShipment = {
  id: string;
  photoUrl: string;
  createdAt: string;
  requests: { id: string; customerName: string; productRef: string; productName: string; unit: string | null; suppliedQty: number }[];
};

const qty = (value: number) => value.toLocaleString("id-ID", { maximumFractionDigits: 2 });
const dayKey = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(iso));
const dayLabel = (iso: string) => new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Jakarta" }).format(new Date(iso));
const clock = (iso: string) => new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" }).format(new Date(iso));
/** Jumlah per barang dalam satu surat jalan (beberapa customer bisa memesan barang yang sama). */
function totalsPerProduct(requests: InvoiceShipment["requests"]) {
  const map = new Map<string, { productName: string; unit: string | null; suppliedQty: number }>();
  for (const r of requests) {
    if (r.suppliedQty <= 0) continue;
    const key = r.productRef.toUpperCase();
    const entry = map.get(key) ?? { productName: r.productName, unit: r.unit, suppliedQty: 0 };
    entry.suppliedQty = Math.round((entry.suppliedQty + r.suppliedQty) * 100) / 100;
    map.set(key, entry);
  }
  return Array.from(map.values());
}

const box = "h-5 w-5 shrink-0 rounded border-slate-400 accent-brand-700";

/** Invoice: pilih surat jalan (per hari), lalu satu tombol untuk foto invoice dan kirim. */
export function TokoBawahInvoiceForm({ shipments, endpoint, askName = false }: { shipments: InvoiceShipment[]; endpoint: string; askName?: boolean }) {
  const router = useRouter();
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [name] = useState(() => {
    if (!askName || typeof window === "undefined") return "";
    try { return window.localStorage.getItem("toko-bawah-nama") ?? ""; } catch { return ""; }
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const days = useMemo(() => {
    const map = new Map<string, { key: string; label: string; items: InvoiceShipment[] }>();
    for (const row of shipments) {
      const key = dayKey(row.createdAt);
      const day = map.get(key) ?? { key, label: dayLabel(row.createdAt), items: [] };
      day.items.push(row);
      map.set(key, day);
    }
    return Array.from(map.values());
  }, [shipments]);

  const selected = shipments.filter((row) => checked[row.id]);
  const setMany = (items: InvoiceShipment[], on: boolean) => setChecked((prev) => ({ ...prev, ...Object.fromEntries(items.map((row) => [row.id, on])) }));

  async function send(file: File) {
    if (!selected.length) return;
    setBusy(true);
    setMessage(null);
    try {
      const form = new FormData();
      form.set("shipmentIds", JSON.stringify(selected.map((row) => row.id)));
      form.set("photo", await shrinkPhoto(file));
      if (askName) form.set("name", name.trim());
      const response = await fetch(endpoint, { method: "POST", body: form });
      const json = await response.json().catch(() => ({}));
      if (!response.ok || !json.success) throw new Error(json.message || "Invoice gagal disimpan.");
      setChecked({});
      setMessage({ tone: "ok", text: `Invoice tersimpan: ${selected.length} surat jalan. Sedang dicocokkan.` });
      router.refresh();
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? error.message : "Invoice gagal disimpan." });
    } finally {
      setBusy(false);
    }
  }

  if (!shipments.length) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white px-4 py-6 text-center">
        <p className="font-semibold text-slate-900">Semua surat jalan sudah diinvoice.</p>
        {message?.tone === "ok" && <p role="status" className="mt-1 text-sm text-emerald-800">{message.text}</p>}
      </div>
    );
  }

  return (
    <div>
      <p className="mb-3 text-sm text-slate-800">Centang surat jalan yang masuk invoice ini, lalu foto invoicenya.</p>
      <div className="space-y-5">
        {days.map((day) => {
          const count = day.items.filter((row) => checked[row.id]).length;
          const dayId = `hari-${day.key}`;
          return (
            <section key={day.key} aria-labelledby={`${dayId}-judul`}>
              <div className="mb-2 flex items-center justify-between gap-3">
                <h4 id={`${dayId}-judul`} className="font-semibold text-slate-900">{day.label} <span className="font-normal text-slate-700">({day.items.length})</span></h4>
                <label htmlFor={dayId} className="flex min-h-11 shrink-0 cursor-pointer items-center gap-2 text-sm font-semibold text-slate-900">
                  <input id={dayId} type="checkbox" className={box} checked={count === day.items.length}
                    ref={(el) => { if (el) el.indeterminate = count > 0 && count < day.items.length; }}
                    onChange={(event) => setMany(day.items, event.target.checked)} />
                  Pilih semua
                </label>
              </div>
              <ul className="space-y-2">
                {day.items.map((row) => {
                  const on = Boolean(checked[row.id]);
                  const customers = Array.from(new Set(row.requests.map((r) => r.customerName)));
                  return (
                    <li key={row.id}>
                      <label htmlFor={`sj-${row.id}`} className={`flex cursor-pointer gap-3 rounded-xl border bg-white p-3 ${on ? "border-brand-700 ring-1 ring-brand-700" : "border-slate-200"}`}>
                        <input id={`sj-${row.id}`} type="checkbox" className={`${box} mt-0.5`} checked={on} onChange={(event) => setMany([row], event.target.checked)} />
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={row.photoUrl} alt="" className="h-14 w-14 shrink-0 rounded-lg border border-slate-200 object-cover" />
                        <span className="min-w-0 flex-1">
                          <span className="block font-semibold leading-snug text-slate-900 [overflow-wrap:anywhere]">{customers.join(", ")}</span>
                          <span className="block text-xs text-slate-700">Surat jalan {clock(row.createdAt)} · {row.requests.length} barang</span>
                          <span className="mt-1 block text-sm text-slate-800">
                            {totalsPerProduct(row.requests).map((r) => `${r.productName} ${qty(r.suppliedQty)}${r.unit ? ` ${r.unit}` : ""}`).join(" · ")}
                          </span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>

      <PhotoSubmitBar
        id="foto-invoice"
        busy={busy}
        disabled={!selected.length}
        label={`Foto invoice & kirim · ${selected.length} surat jalan`}
        idleLabel="Pilih surat jalan dulu"
        message={message}
        onPhoto={(file) => void send(file)}
      />
    </div>
  );
}
