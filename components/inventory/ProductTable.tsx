"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/ToastProvider";
import { markupPercent } from "@/lib/inventory/shipmentCore";
import { defaultPcsPerUnit } from "@/lib/inventory/costCalculator";
import { DISPLAY_CURRENCIES, convertFromIdr, formatDisplayMoney, type DisplayCurrencyCode, type DisplayRates } from "@/lib/currency/displayCurrencies";

const DISPLAY_CURRENCY_KEY = "slm-master-barang-mata-uang";
const DISPLAY_CURRENCY_EVENT = "slm-mata-uang-tampilan";
const NO_RATES: DisplayRates = { RMB: null, SGD: null, MYR: null, THB: null };

function subscribeDisplayCurrency(onChange: () => void) {
  window.addEventListener(DISPLAY_CURRENCY_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(DISPLAY_CURRENCY_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function readDisplayCurrency() {
  try { return localStorage.getItem(DISPLAY_CURRENCY_KEY) || "IDR"; } catch { return "IDR"; }
}

export type ProductRow = {
  id: string; sku: string; name: string; category: string | null; brand: string | null; unit: string;
  unitsPerKoli: number | null; minimumStock: number; costPrice: number; priceRmb: number | null; extraCostIdr: number; sellingPrice: number; katalogPromoPrice?: number | null;
  cbmPerUnit?: number | null; cbmRateIdr?: number | null; pcsPerUnit?: number | null;
  ownership?: string; consignorName?: string | null;
  totalQuantity: number; totalKoliText: string; erpProductId: number | null;
};

const fmt = (n: number | null | undefined, d = 2) => (n == null ? "-" : n.toLocaleString("id-ID", { maximumFractionDigits: d }));

export function ProductTable({ rows, rate, cbmRate = null, canManage, canDelete = false, initialEditingId, categories = [], displayRates = NO_RATES }: { rows: ProductRow[]; rate: number | null; cbmRate?: number | null; canManage: boolean; canDelete?: boolean; initialEditingId?: string; categories?: string[]; displayRates?: DisplayRates }) {
  const [editing, setEditing] = useState<string | null>(canManage && initialEditingId ? initialEditingId : null);
  // Pilihan mata uang hanya mengubah tampilan kolom Modal dan Harga Jual; diingat per perangkat.
  const savedCurrency = useSyncExternalStore(subscribeDisplayCurrency, readDisplayCurrency, () => "IDR");
  const known = DISPLAY_CURRENCIES.find((item) => item.code === savedCurrency)?.code ?? "IDR";
  // Kurs yang dihapus atau belum diatur: kembali ke Rupiah.
  const currency: DisplayCurrencyCode = known !== "IDR" && displayRates[known] ? known : "IDR";
  const chooseCurrency = (next: DisplayCurrencyCode) => {
    try { localStorage.setItem(DISPLAY_CURRENCY_KEY, next); } catch { /* penyimpanan browser tidak tersedia */ }
    window.dispatchEvent(new Event(DISPLAY_CURRENCY_EVENT));
  };
  const activeRate = currency === "IDR" ? null : displayRates[currency];
  const money = (amountIdr: number) => {
    const converted = currency === "IDR" ? null : convertFromIdr(amountIdr, currency, displayRates);
    if (converted == null) return fmt(amountIdr);
    return <>{formatDisplayMoney(converted, currency)}<div className="text-xs font-normal text-slate-600">Rp {fmt(amountIdr)}</div></>;
  };
  const editorRef = useRef<HTMLDivElement>(null);
  const editingRow = rows.find((x) => x.id === editing);
  useEffect(() => {
    if (editing) editorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [editing]);
  return (
    <>
      {/* Form edit di luar tabel supaya tetap utuh di layar HP (tabel bisa digeser ke samping). */}
      {editingRow && (
        <div ref={editorRef} className="aj-surface mb-4 scroll-mt-4 border-brand-300 p-4">
          <h3 className="mb-3 font-bold text-slate-900">Ubah {editingRow.sku}</h3>
          <ProductEditor key={editingRow.id} row={editingRow} rate={rate} cbmRate={cbmRate} categories={categories} onDone={() => setEditing(null)} />
        </div>
      )}
    <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <label htmlFor="mata-uang-tampilan" className="font-semibold text-slate-800">Tampilkan harga dalam</label>
      <select id="mata-uang-tampilan" value={currency} onChange={(event) => chooseCurrency(event.target.value as DisplayCurrencyCode)} className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-800 focus:border-brand-600 focus:outline-none">
        {DISPLAY_CURRENCIES.map((item) => {
          const missing = item.code !== "IDR" && !displayRates[item.code];
          return <option key={item.code} value={item.code} disabled={missing}>{item.code} · {item.label}{missing ? " (kurs belum diatur)" : ""}</option>;
        })}
      </select>
      {activeRate ? <span className="text-slate-600">1 {currency} = Rp {activeRate.toLocaleString("id-ID", { maximumFractionDigits: 4 })}. Hanya tampilan; harga tersimpan tetap Rupiah.</span> : null}
    </div>
    <div className="aj-surface mb-8 overflow-x-auto">
      <table className="min-w-full text-sm">
        <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-600">
          <tr>
            <th className="px-3 py-2">Kode</th><th className="px-3 py-2">Nama</th><th className="px-3 py-2">Satuan</th><th className="px-3 py-2 text-right">Isi per koli</th>
            <th className="px-3 py-2 text-right">Harga RMB</th><th className="px-3 py-2 text-right">Modal</th><th className="px-3 py-2 text-right">Harga Jual</th><th className="px-3 py-2 text-right">Mark-up</th>
            <th className="px-3 py-2 text-right">Total Stok</th><th className="px-3 py-2" />
          </tr>
        </thead>
        <tbody>
          {rows.map((x) => (
              <tr key={x.id} className={`border-t border-slate-100 ${editing === x.id ? "bg-brand-50" : ""}`}>
                <td className="px-3 py-2 font-mono text-xs font-semibold">{x.sku}</td>
                <td className="px-3 py-2"><Link className="hover:text-brand-800" href={`/inventory/mutasi?productId=${x.id}`}>{x.name}</Link><div className="text-xs text-slate-600">{x.ownership === "CONSIGNMENT" && <span className="mr-1 rounded bg-amber-50 px-1 font-semibold text-amber-800">Titipan{x.consignorName ? ` · ${x.consignorName}` : ""}</span>}{[x.category, x.brand].filter(Boolean).join(" / ")}</div></td>
                <td className="px-3 py-2">{x.unit}</td>
                <td className="px-3 py-2 text-right tabular-nums">{x.unitsPerKoli ? `${fmt(x.unitsPerKoli)} ${x.unit}` : "-"}</td>
                <td className="px-3 py-2 text-right tabular-nums">{x.priceRmb != null ? (defaultPcsPerUnit(x.unit, x.pcsPerUnit) ? <>¥ {fmt(x.priceRmb / defaultPcsPerUnit(x.unit, x.pcsPerUnit)!, 4)}<span className="text-xs text-slate-500">/pcs</span><div className="text-xs text-slate-600">¥ {fmt(x.priceRmb, 4)}/{x.unit}</div></> : `¥ ${fmt(x.priceRmb, 4)}`) : "-"}{x.priceRmb != null && x.cbmPerUnit ? <div className="text-xs text-slate-600">{fmt(x.cbmPerUnit, 6)} CBM</div> : null}{x.priceRmb != null && x.extraCostIdr ? <div className="text-xs text-slate-600">+ Rp {fmt(x.extraCostIdr)}</div> : null}</td>
                <td className="px-3 py-2 text-right tabular-nums">{money(x.costPrice)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{money(x.sellingPrice)}</td>
                <MarkupCell cost={x.costPrice} sell={x.sellingPrice} />
                <td className={`whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums ${x.minimumStock > 0 && x.totalQuantity <= x.minimumStock ? "text-red-800" : ""}`}>
                  {x.totalKoliText}{x.unitsPerKoli && x.totalQuantity ? <div className="text-xs font-normal text-slate-600">{fmt(x.totalQuantity)} {x.unit}</div> : null}
                </td>
                <td className="px-3 py-2 text-right"><div className="flex items-center justify-end gap-1">{canManage && <button className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold text-brand-800 hover:bg-brand-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600" onClick={() => setEditing(editing === x.id ? null : x.id)}>{editing === x.id ? "Tutup" : "Ubah"}</button>}{canDelete && <DeleteProductButton row={x} />}</div></td>
              </tr>
          ))}
          {!rows.length && <tr><td colSpan={10} className="px-3 py-8 text-center text-slate-600">Belum ada barang.</td></tr>}
        </tbody>
      </table>
    </div>
    </>
  );
}

function MarkupCell({ cost, sell }: { cost: number; sell: number }) {
  const m = markupPercent(cost, sell);
  return <td className={`px-3 py-2 text-right tabular-nums ${m == null ? "text-slate-400" : m < 0 ? "font-semibold text-rose-700" : ""}`}>{m == null ? "-" : `${fmt(m, 1)}%`}</td>;
}

function DeleteProductButton({ row }: { row: ProductRow }) {
  const router = useRouter();
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
  async function remove() {
    if (!window.confirm(`Hapus ${row.sku} ${row.name}?\n\nKalau barang ini pernah dipakai di penjualan atau dokumen stok, barang hanya dinonaktifkan supaya riwayatnya tetap utuh.`)) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/inventory/products/${encodeURIComponent(row.id)}`, { method: "DELETE" });
      const json = await res.json().catch(() => ({}));
      if (!json.success) return showToast(json.message || "Gagal menghapus barang.", "error");
      showToast(json.data?.mode === "deleted" ? `${row.sku} dihapus.` : `${row.sku} sudah punya riwayat, jadi dinonaktifkan dan hilang dari daftar.`, "success");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }
  return (
    <button type="button" disabled={busy} onClick={remove} aria-label={`Hapus ${row.sku}`}
      className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold text-red-700 hover:bg-red-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-600 disabled:opacity-50">
      {busy ? "Menghapus…" : "Hapus"}
    </button>
  );
}

function ProductEditor({ row, rate, cbmRate, categories, onDone }: { row: ProductRow; rate: number | null; cbmRate: number | null; categories: string[]; onDone: () => void }) {
  const router = useRouter();
  const { showToast } = useToast();
  const s = (n: number | null | undefined) => (n == null ? "" : String(n));
  const initialPcs = defaultPcsPerUnit(row.unit, row.pcsPerUnit);
  const [f, setF] = useState({ name: row.name, category: row.category ?? "", unit: row.unit, unitsPerKoli: s(row.unitsPerKoli),
    pcsPerUnit: s(initialPcs),
    // Harga RMB diisi per pcs; yang disimpan per satuan (per pcs × isi pcs).
    rmbPerPcs: row.priceRmb != null && initialPcs ? s(Math.round((row.priceRmb / initialPcs) * 10000) / 10000) : "",
    priceRmb: s(row.priceRmb), extraCostIdr: s(row.extraCostIdr || null), costPrice: s(row.costPrice), sellingPrice: s(row.sellingPrice), katalogPromoPrice: s(row.katalogPromoPrice), minimumStock: s(row.minimumStock), cbmPerUnit: s(row.cbmPerUnit), cbmRateIdr: s(row.cbmRateIdr), ownership: row.ownership ?? "OWN", consignorName: row.consignorName ?? "" });
  const [busy, setBusy] = useState(false);
  const pcs = Number(f.pcsPerUnit) > 0 ? Number(f.pcsPerUnit) : null;
  const rmbPerPcs = f.rmbPerPcs.trim() === "" ? null : Number(f.rmbPerPcs.replace(",", "."));
  // undefined = harga per pcs diisi tetapi isi pcs belum ada, jadi harga per satuan belum bisa dihitung.
  // RMB kosong atau 0 = tanpa RMB: modal diisi manual dalam Rupiah.
  const rmb = rmbPerPcs == null || !(rmbPerPcs > 0) ? null : pcs ? Math.round(rmbPerPcs * pcs * 10000) / 10000 : undefined;
  const cbm = Number(f.cbmPerUnit) || 0;
  const cbmTariff = f.cbmRateIdr.trim() === "" ? cbmRate ?? 0 : Number(f.cbmRateIdr) || 0;
  const freight = Math.round(cbm * cbmTariff * 100) / 100;
  const previewCost = rmb != null && rate ? Math.round((rmb * rate + freight + (Number(f.extraCostIdr) || 0)) * 100) / 100 : null;
  const markup = markupPercent(previewCost ?? (Number(f.costPrice) || 0), Number(f.sellingPrice) || 0);

  async function save() {
    if (rmb === undefined) return showToast(`Isi dulu jumlah pcs per ${f.unit || "satuan"}.`, "error");
    setBusy(true);
    try {
      const payload = {
        name: f.name, unit: f.unit,
        // Kosong = kategori tidak diubah.
        ...(f.category.trim() && f.category.trim() !== (row.category ?? "") ? { category: f.category.trim() } : {}),
        unitsPerKoli: f.unitsPerKoli.trim() === "" ? null : Number(f.unitsPerKoli),
        pcsPerUnit: pcs ? Math.round(pcs) : null,
        priceRmb: rmb,
        extraCostIdr: Number(f.extraCostIdr) || 0,
        cbmPerUnit: f.cbmPerUnit.trim() === "" ? null : Number(f.cbmPerUnit),
        cbmRateIdr: f.cbmRateIdr.trim() === "" ? null : Number(f.cbmRateIdr),
        ...(f.ownership !== (row.ownership ?? "OWN") ? { ownership: f.ownership } : {}),
        consignorName: f.ownership === "CONSIGNMENT" ? f.consignorName.trim() || undefined : undefined,
        costPrice: Number(f.costPrice) || 0,
        sellingPrice: Number(f.sellingPrice) || 0,
        katalogPromoPrice: f.katalogPromoPrice.trim() === "" ? null : Number(f.katalogPromoPrice),
        minimumStock: Number(f.minimumStock) || 0
      };
      const res = await fetch(`/api/inventory/products/${row.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const json = await res.json();
      if (!json.success) return showToast(json.message || "Gagal menyimpan.", "error");
      showToast(`Barang ${row.sku} diperbarui.`, "success");
      onDone(); router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const input = "min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-100 disabled:text-slate-700";
  const field = (label: string, key: keyof typeof f, extra?: React.InputHTMLAttributes<HTMLInputElement>) => (
    <label className="space-y-1 text-xs font-semibold text-slate-700"><span>{label}</span><input className={input} value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} {...extra} /></label>
  );
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-4 lg:grid-cols-5">
        <div className="sm:col-span-2">{field("Nama", "name")}</div>
        {/* Pilih kategori yang ada, atau ketik kategori baru. */}
        {field("Kategori", "category", { list: `kategori-${row.id}`, placeholder: "pilih atau ketik baru", autoComplete: "off" })}
        <datalist id={`kategori-${row.id}`}>{categories.map((c) => <option key={c} value={c} />)}</datalist>
        {field("Satuan", "unit")}
        {field(`Isi per koli (${f.unit || "Lusin"})`, "unitsPerKoli", { inputMode: "decimal", placeholder: "mis. 60" })}
        {field(`Isi pcs per ${f.unit || "Lusin"}`, "pcsPerUnit", { inputMode: "numeric", placeholder: "lusin = 12" })}
        {field("Harga RMB per pcs", "rmbPerPcs", { inputMode: "decimal", placeholder: "kosong = tanpa RMB" })}
        {field(`CBM per ${f.unit || "Lusin"}`, "cbmPerUnit", { inputMode: "decimal", placeholder: "mis. 0.0021" })}
        {field("Tarif CBM khusus (Rp)", "cbmRateIdr", { inputMode: "decimal", placeholder: cbmRate ? `global ${cbmRate.toLocaleString("id-ID")}` : "pakai tarif global" })}
        {field(`Biaya lain per ${f.unit || "Lusin"} (Rp)`, "extraCostIdr", { inputMode: "decimal", placeholder: "0" })}
        {field(`Modal per ${f.unit || "Lusin"} (Rp)`, "costPrice", { inputMode: "decimal", disabled: previewCost != null })}
        {field(`Harga Jual per ${f.unit || "Lusin"} (Rp)`, "sellingPrice", { inputMode: "decimal" })}
        {field(`Harga promo katalog per ${f.unit || "Lusin"} (Rp)`, "katalogPromoPrice", { inputMode: "decimal", placeholder: "kosong = tanpa promo" })}
        <label className="space-y-1 text-xs font-semibold text-slate-700"><span>Kepemilikan</span>
          <select className={input} value={f.ownership} onChange={(e) => setF({ ...f, ownership: e.target.value })}>
            <option value="OWN">Milik SLM</option>
            <option value="CONSIGNMENT">Titipan pihak lain</option>
          </select>
        </label>
        {f.ownership === "CONSIGNMENT" && field("Nama penitip", "consignorName", { placeholder: "mis. Toko Mawar" })}
      </div>
      {f.ownership === "CONSIGNMENT" && (
        <p className="text-xs text-slate-600">Barang titipan tidak dihitung sebagai aset SLM. Saat terjual, modalnya dicatat sebagai utang ke penitip. Kepemilikan hanya bisa diganti saat stoknya 0.</p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
        <span>{rmb === undefined ? "Isi dulu jumlah pcs per satuan agar harga per pcs bisa dihitung. " : null}{previewCost != null ? <>Modal otomatis: ¥{f.rmbPerPcs} × {pcs} pcs = ¥{rmb} × Rp {rate?.toLocaleString("id-ID")}{freight ? ` + ongkir CBM Rp ${freight.toLocaleString("id-ID")}` : ""}{Number(f.extraCostIdr) ? ` + Rp ${Number(f.extraCostIdr).toLocaleString("id-ID")}` : ""} = <b>Rp {previewCost.toLocaleString("id-ID")}</b>{markup != null ? <> · mark-up <b>{markup.toLocaleString("id-ID")}%</b></> : null}</> : rmb != null ? "Kurs RMB belum diatur, jadi modal belum dihitung otomatis." : "Isi Harga RMB agar modal ikut berubah saat kurs RMB diganti."}</span>
        <div className="flex gap-2"><Button variant="secondary" className="min-h-11" onClick={onDone}>Batal</Button><Button className="min-h-11" onClick={save} disabled={busy}>{busy ? "Menyimpan..." : "Simpan"}</Button></div>
      </div>
    </div>
  );
}
