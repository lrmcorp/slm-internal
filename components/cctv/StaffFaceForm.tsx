"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { ConfirmationModal } from "@/components/ui/ConfirmationModal";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { STAFF_ROLES, type StaffProfile } from "@/lib/cctv/peopleFormat";

export function StaffFaceForm({ profile, seenText }: { profile: StaffProfile; seenText: string }) {
  const router = useRouter();
  const [name, setName] = useState(profile.name ?? "");
  const [role, setRole] = useState<string>(profile.role ?? "");
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const [photoMissing, setPhotoMissing] = useState(false);
  const isCandidate = profile.status === "candidate";
  const label = profile.name ?? `Wajah ${profile.id}`;

  async function send(init: RequestInit, done: string) {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch(`/api/cctv/staff/${profile.id}`, init);
      const body = (await response.json().catch(() => null)) as { message?: string; data?: { merged?: boolean } } | null;
      if (!response.ok) throw new Error(body?.message || "Gagal menyimpan. Coba lagi.");
      setMessage({ error: false, text: body?.data?.merged ? "Digabung dengan staf yang namanya sama." : done });
      router.refresh();
    } catch (error) {
      setMessage({ error: true, text: error instanceof TypeError ? "Tidak ada koneksi. Coba lagi." : (error as Error).message });
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    void send({ method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, role }) }, "Tersimpan.");
  }

  return (
    <li className="flex gap-4 px-5 py-4 sm:px-6">
      {photoMissing ? (
        <div className="flex h-24 w-20 shrink-0 items-center justify-center border border-slate-200 bg-slate-50 px-1 text-center text-xs text-slate-600">Foto tidak ada</div>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`/api/cctv/staff/${profile.id}/photo`} alt={`Wajah ${label}`} width={80} height={96} loading="lazy" onError={() => setPhotoMissing(true)} className="h-24 w-20 shrink-0 border border-slate-200 object-cover" />
      )}
      <form onSubmit={save} className="grid min-w-0 flex-1 gap-3 sm:grid-cols-[minmax(0,1fr)_10rem_auto] sm:items-end">
        <label className="min-w-0 text-sm font-semibold text-slate-700">
          Nama
          <Input className="mt-1 min-h-11" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required autoComplete="off" />
        </label>
        <label className="text-sm font-semibold text-slate-700">
          Bagian
          <Select className="mt-1 min-h-11" value={role} onChange={(e) => setRole(e.target.value)} required>
            <option value="" disabled>Pilih bagian</option>
            {Object.entries(STAFF_ROLES).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
          </Select>
        </label>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy} className="h-11">{busy ? "Menyimpan..." : "Simpan"}</Button>
          <Button type="button" variant="secondary" disabled={busy} className="h-11" onClick={() => setConfirming(true)}>{isCandidate ? "Bukan staf" : "Hapus"}</Button>
        </div>
        <p role="status" className={`text-sm sm:col-span-3 ${message?.error ? "text-red-700" : "text-slate-600"}`}>{message?.text ?? seenText}</p>
      </form>
      <ConfirmationModal
        isOpen={confirming}
        onCancel={() => setConfirming(false)}
        onConfirm={() => send({ method: "DELETE" }, "Terhapus.")}
        title={`Hapus ${label}?`}
        message="Wajah, foto, dan catatan orang ini dihapus dari server CCTV dan tidak bisa dikembalikan."
        confirmText="Hapus"
        cancelText="Batal"
        variant="danger"
        isLoading={busy}
      />
    </li>
  );
}
