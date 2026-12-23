"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { SearchableSelect } from "@/components/ui/SearchableSelect";

type Product = { sku: string; name: string; unit: string };

const focusRing = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";

/** Owner/Admin: pesan stok ke toko bawah tanpa penjualan. Masuk ke daftar toko bawah atas nama pembuatnya. */
export function PurchaseRequestForm({ products }: { products: Product[] }) {
  const router = useRouter();
  const [items, setItems] = useState<{ sku: string; quantity: string }[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const bySku = new Map(products.map((p) => [p.sku, p]));

  function add(sku: string) {
    setMessage(null);
    if (items.some((item) => item.sku === sku)) return setMessage({ tone: "error", text: "Barang ini sudah ada di daftar." });
    setItems([...items, { sku, quantity: "" }]);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setMessage(null);
    if (!items.length) return setMessage({ tone: "error", text: "Tambahkan minimal satu barang." });
    const empty = items.find((item) => !(Number(item.quantity.replace(",", ".")) > 0));
    if (empty) return setMessage({ tone: "error", text: `Isi jumlah ${bySku.get(empty.sku)?.name ?? empty.sku}.` });
    setBusy(true);
    try {
      const response = await fetch("/api/toko-bawah/purchase-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note: note.trim() || undefined, items: items.map((item) => ({ sku: item.sku, quantity: Number(item.quantity.replace(",", ".")) })) })
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok || !json.success) throw new Error(json.message || "PR gagal disimpan.");
      setItems([]);
      setNote("");
      setMessage({ tone: "ok", text: `${json.data.number} terkirim ke toko bawah.` });
      router.refresh();
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? error.message : "PR gagal disimpan." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3 p-4">
      {items.length > 0 && (
        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
          {items.map((item, index) => {
            const product = bySku.get(item.sku);
            return (
              <li key={item.sku} className="flex items-center gap-2 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="font-mono text-sm font-semibold text-slate-900 [overflow-wrap:anywhere]">{item.sku}</p>
                  <p className="text-xs text-slate-700 [overflow-wrap:anywhere]">{product?.name}</p>
                </div>
                <label className="flex shrink-0 items-center gap-1.5 text-sm">
                  <span className="sr-only">Jumlah {product?.name}</span>
                  <input
                    inputMode="decimal"
                    value={item.quantity}
                    placeholder="0"
                    onChange={(event) => setItems(items.map((it, i) => (i === index ? { ...it, quantity: event.target.value } : it)))}
                    className={`min-h-11 w-20 rounded-lg border border-slate-300 bg-white px-2 text-right text-base tabular-nums text-slate-900 ${focusRing}`}
                  />
                  <span className="w-12 text-xs text-slate-700">{product?.unit}</span>
                </label>
                <button type="button" onClick={() => setItems(items.filter((_, i) => i !== index))} className={`min-h-11 shrink-0 px-2 text-xs font-semibold text-slate-800 underline underline-offset-2 ${focusRing}`}>
                  Hapus
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <SearchableSelect
        options={products.map((p) => ({ value: p.sku, label: p.name, description: `${p.sku} · ${p.unit}` }))}
        onSelect={add}
        placeholder="+ Tambah barang"
        searchPlaceholder="Cari kode / nama barang"
        buttonClassName="min-h-11"
      />
      <label className="block text-sm text-slate-800">
        Catatan untuk toko bawah <span className="text-slate-600">(opsional)</span>
        <input value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} className={`mt-1 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900 ${focusRing}`} />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={busy} className={`min-h-11 rounded-lg bg-brand-700 px-5 text-sm font-semibold text-white hover:bg-brand-800 disabled:opacity-60 ${focusRing}`}>
          {busy ? "Mengirim…" : "Kirim PR ke toko bawah"}
        </button>
        {message && <p role={message.tone === "error" ? "alert" : "status"} className={`text-sm ${message.tone === "error" ? "text-red-700" : "text-emerald-800"}`}>{message.text}</p>}
      </div>
    </form>
  );
}
