"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

const button = "min-h-11 rounded-lg px-3 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-60";

function useAction() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(url: string, init: RequestInit) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(url, init);
      const json = await response.json().catch(() => ({}));
      if (!response.ok || json.success === false) throw new Error(json.message || "Gagal.");
      router.refresh();
      return json;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal.");
      return null;
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}

/** Riwayat Penjualan: pesan barang stok kosong yang belum dicentang saat nota dibuat. */
export function OrderMissedButton({ saleId, count }: { saleId: string; count: number }) {
  const { busy, error, run } = useAction();
  return (
    <div className="mt-2">
      <button type="button" disabled={busy} onClick={() => run("/api/toko-bawah/requests/from-sale", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ saleId }) })} className={`${button} w-full bg-orange-800 text-white md:w-auto`}>
        {busy ? "Mengirim..." : `Pesan ${count} barang ke toko bawah`}
      </button>
      {error && <p role="alert" className="mt-1 text-sm text-red-700">{error}</p>}
    </div>
  );
}

/** Tombol konfirmasi Admin: invoice sudah dicek, atau nota penjualan sudah diubah manual. */
export function ConfirmButton({ url, label }: { url: string; label: string }) {
  const { busy, error, run } = useAction();
  return (
    <span className="inline-flex flex-col gap-1">
      <button type="button" disabled={busy} onClick={() => run(url, { method: "PATCH" })} className={`${button} bg-brand-700 text-white hover:bg-brand-800`}>
        {label}
      </button>
      {error && <span role="alert" className="text-xs text-red-700">{error}</span>}
    </span>
  );
}

/** Owner: oke-kan surat jalan setelah foto dan daftar barang dicocokkan; bisa dibatalkan. */
export function ShipmentOkButton({ id, confirmed, manual }: { id: string; confirmed: boolean; manual: boolean }) {
  const { busy, error, run } = useAction();
  const url = `/api/toko-bawah/shipments/${id}`;
  return (
    <span className="inline-flex flex-col gap-1">
      {confirmed ? (
        <button type="button" disabled={busy} onClick={() => run(url, { method: "DELETE" })} className={`${button} border border-slate-300 bg-white text-slate-900 hover:bg-slate-50`}>
          Batalkan oke
        </button>
      ) : (
        <button type="button" disabled={busy} onClick={() => run(url, { method: "PATCH" })} className={`${button} bg-brand-700 px-5 text-white hover:bg-brand-800`}>
          {manual ? "Oke, nota sudah diubah" : "Oke, surat jalan cocok"}
        </button>
      )}
      {error && <span role="alert" className="text-xs text-red-700">{error}</span>}
    </span>
  );
}

/** Owner: terima barang PR dari surat jalan; jumlah kiriman masuk stok toko utama. */
export function ReceivePrButton({ shipmentId, count }: { shipmentId: string; count: number }) {
  const { busy, error, run } = useAction();
  return (
    <span className="inline-flex flex-col gap-1">
      <button
        type="button"
        disabled={busy}
        onClick={() => { if (window.confirm(`Terima ${count} barang PR ke stok toko utama?`)) void run(`/api/toko-bawah/shipments/${shipmentId}/terima`, { method: "POST" }); }}
        className={`${button} bg-brand-700 px-5 text-white hover:bg-brand-800`}
      >
        {busy ? "Menyimpan…" : `Terima ke stok (${count} barang PR)`}
      </button>
      {error && <span role="alert" className="text-xs text-red-700">{error}</span>}
    </span>
  );
}

export function TokoBawahSettingsCard({ phone, link, autoReady }: { phone: string; link: string | null; autoReady: boolean }) {
  const { busy, error, run } = useAction();
  const [value, setValue] = useState(phone);
  const [copied, setCopied] = useState(false);
  return (
    <section aria-labelledby="pengaturan-toko-bawah" className={phone ? "p-4" : "rounded-xl border border-slate-200 bg-white p-4"}>
      <h2 id="pengaturan-toko-bawah" className="font-semibold text-slate-900">Nomor WhatsApp dan link toko bawah</h2>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1 basis-52">
          <label htmlFor="wa-toko-bawah" className="text-sm text-slate-800">Nomor WA toko bawah</label>
          <input id="wa-toko-bawah" inputMode="tel" value={value} onChange={(event) => setValue(event.target.value)} placeholder="08…" className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-700" />
        </div>
        <button type="button" disabled={busy} onClick={() => run("/api/toko-bawah/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ phone: value }) })} className={`${button} bg-brand-700 text-white hover:bg-brand-800`}>
          Simpan
        </button>
      </div>
      {!autoReady && <p className="mt-2 text-sm text-amber-900">WhatsApp otomatis belum aktif di server. Pesanan tetap bisa dikirim lewat tombol &quot;Kirim ulang ke WA&quot;.</p>}
      {link ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="min-w-0 flex-1 basis-52 break-all font-mono text-slate-800">{link}</span>
          <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { setCopied(false); } }} className={`${button} border border-slate-300 bg-white text-slate-900 hover:bg-slate-50`}>
            {copied ? "Tersalin" : "Salin link"}
          </button>
          <button type="button" disabled={busy} onClick={() => { if (window.confirm("Ganti link? Link lama tidak bisa dipakai lagi.")) void run("/api/toko-bawah/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ resetLink: true }) }); }} className={`${button} border border-slate-300 bg-white text-slate-900 hover:bg-slate-50`}>
            Ganti link
          </button>
        </div>
      ) : (
        <p className="mt-2 text-sm text-slate-800">Simpan nomor WA sekali untuk membuat link toko bawah.</p>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    </section>
  );
}
