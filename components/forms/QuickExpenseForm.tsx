"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { RupiahInput } from "@/components/ui/RupiahInput";
import { Select } from "@/components/ui/Select";
import { QUICK_EXPENSE_PURPOSES } from "@/lib/expenses/quickPurposes";

type Recent = { id: string; purpose: string; amount: number; approvalStatus: string; createdAt: string };

const STATUS: Record<string, string> = {
  pending_approval: "Menunggu persetujuan",
  approved: "Disetujui",
  rejected: "Ditolak"
};

const rupiah = (value: number) => `Rp${Math.round(value).toLocaleString("id-ID")}`;

/** Uang kecil: pilih keperluan, isi nominal, simpan. */
export function QuickExpenseForm({ recent }: { recent: Recent[] }) {
  const router = useRouter();
  const [purpose, setPurpose] = useState("");
  const [amount, setAmount] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!purpose) return setMessage({ ok: false, text: "Pilih keperluan dulu." });
    if (!(Number(amount) > 0)) return setMessage({ ok: false, text: "Isi nominal dulu." });
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/expenses/quick", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ purpose, amount: Number(amount) }) });
      const json = await res.json().catch(() => null) as { success?: boolean; message?: string } | null;
      if (!json?.success) return setMessage({ ok: false, text: json?.message || "Gagal disimpan. Coba lagi." });
      setMessage({ ok: true, text: `Tersimpan: ${purpose} ${rupiah(Number(amount))}.` });
      setPurpose("");
      setAmount("");
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-md">
      <form onSubmit={save} className="aj-surface space-y-4 p-5">
        <label className="block text-sm font-semibold text-slate-800">
          Keperluan
          <Select className="mt-1 min-h-11" value={purpose} onChange={(event) => setPurpose(event.target.value)}>
            <option value="">Pilih keperluan</option>
            {QUICK_EXPENSE_PURPOSES.map((item) => <option key={item} value={item}>{item}</option>)}
          </Select>
        </label>
        <label className="block text-sm font-semibold text-slate-800">
          Nominal
          <RupiahInput className="mt-1 w-full" value={amount} onChange={setAmount} placeholder="5.000" ariaLabel="Nominal" />
        </label>
        {message && (
          <p role="status" className={`rounded-lg px-3 py-2 text-sm font-medium ${message.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800"}`}>{message.text}</p>
        )}
        <Button type="submit" className="min-h-12 w-full text-base" disabled={saving}>{saving ? "Menyimpan..." : "Simpan"}</Button>
      </form>

      {recent.length > 0 && (
        <section className="mt-5" aria-labelledby="uang-kecil-terakhir">
          <h3 id="uang-kecil-terakhir" className="text-sm font-bold text-slate-700">Terakhir saya input</h3>
          <ul className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
            {recent.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <span>
                  <span className="font-semibold text-slate-900">{item.purpose}</span>
                  <span className="block text-xs text-slate-500">
                    {new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date(item.createdAt))} · {STATUS[item.approvalStatus] || item.approvalStatus}
                  </span>
                </span>
                <span className="font-semibold tabular-nums text-slate-900">{rupiah(item.amount)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
