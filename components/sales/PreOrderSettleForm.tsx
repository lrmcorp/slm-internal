"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Select";

type Rekening = { id: string; name: string; isCash?: boolean };
const rupiah = (value: number) => `Rp${Math.round(value).toLocaleString("id-ID")}`;

/** Pelunasan PO: sisa dibayar penuh + bukti bayar; setelah disimpan stok dipotong dan DO dibuat. */
export function PreOrderSettleForm({ saleId, remaining, rekenings }: { saleId: string; remaining: number; rekenings: Rekening[] }) {
  const router = useRouter();
  const [method, setMethod] = useState<"Cash" | "TF">("Cash");
  const options = rekenings.filter((item) => (method === "Cash" ? item.isCash : !item.isCash));
  const [rekeningId, setRekeningId] = useState("");
  const [proofUrl, setProofUrl] = useState("");
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const selectedRekening = options.some((item) => item.id === rekeningId) ? rekeningId : options[0]?.id || "";

  async function upload(file: File) {
    setUploading(true);
    setMessage(null);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/upload", { method: "POST", body });
      const json = await res.json().catch(() => null) as { success?: boolean; message?: string; data?: { url?: string } } | null;
      if (!res.ok || !json?.success || !json.data?.url) return setMessage({ ok: false, text: json?.message || "Bukti bayar gagal diunggah. Coba lagi." });
      setProofUrl(json.data.url);
    } finally {
      setUploading(false);
    }
  }

  async function save() {
    if (!proofUrl) return setMessage({ ok: false, text: "Upload bukti bayar pelunasan dulu." });
    if (!selectedRekening) return setMessage({ ok: false, text: "Pilih rekening penerima." });
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/sales/${encodeURIComponent(saleId)}/po-settle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paymentMethod: method, rekeningId: selectedRekening, attachmentUrl: proofUrl })
      });
      const json = await res.json().catch(() => null) as { success?: boolean; message?: string } | null;
      if (!json?.success) return setMessage({ ok: false, text: json?.message || "Pelunasan gagal disimpan." });
      setMessage({ ok: true, text: "PO lunas. Stok sudah dipotong dan DO sudah dibuat." });
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="mt-4 rounded-lg border border-sky-200 bg-sky-50/60 p-4" aria-labelledby="po-settle-title">
      <h3 id="po-settle-title" className="text-sm font-bold text-slate-900">Lunasi PO · {rupiah(remaining)}</h3>
      <p className="mt-1 text-xs text-slate-600">Setelah lunas dengan bukti bayar, stok dipotong dan DO muncul di antrean packing.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-medium text-slate-700">
          Metode
          <Select className="mt-1 min-h-11" value={method} onChange={(event) => setMethod(event.target.value as "Cash" | "TF")}>
            <option value="Cash">Cash</option>
            <option value="TF">TF</option>
          </Select>
        </label>
        <label className="text-sm font-medium text-slate-700">
          Rekening penerima
          <Select className="mt-1 min-h-11" value={selectedRekening} onChange={(event) => setRekeningId(event.target.value)}>
            {options.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            {options.length === 0 && <option value="">— rekening belum tersedia —</option>}
          </Select>
        </label>
        <div className="sm:col-span-2">
          <label htmlFor="po-settle-proof" className="block text-sm font-medium text-slate-700">Bukti bayar pelunasan</label>
          <input
            id="po-settle-proof"
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            disabled={uploading || saving}
            className="mt-1 block w-full text-sm file:mr-3 file:min-h-11 file:rounded-lg file:border file:border-slate-300 file:bg-white file:px-4 file:font-semibold file:text-slate-800"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void upload(file);
              event.target.value = "";
            }}
          />
          <p className="mt-1 text-xs text-slate-600" aria-live="polite">
            {uploading ? "Mengunggah bukti bayar..." : proofUrl ? <>Bukti terunggah · <a href={proofUrl} target="_blank" rel="noreferrer" className="font-semibold text-brand-800 underline">Lihat</a></> : "Foto atau PDF bukti pelunasan. Maks. 5 MB."}
          </p>
        </div>
      </div>
      {message && <p role="status" className={`mt-3 rounded-lg px-3 py-2 text-sm font-medium ${message.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800"}`}>{message.text}</p>}
      <Button type="button" className="mt-3 min-h-11 w-full sm:w-auto" onClick={save} disabled={saving || uploading}>
        {saving ? "Menyimpan..." : "Simpan pelunasan"}
      </Button>
    </section>
  );
}
