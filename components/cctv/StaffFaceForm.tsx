"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { ConfirmationModal } from "@/components/ui/ConfirmationModal";
import { StaffIdentityFields } from "@/components/cctv/StaffIdentityFields";
import { ENROLL_TEXT, type EnrollStatus, type StaffProfile } from "@/lib/cctv/peopleFormat";

export function StaffFaceForm({ profile, seenText, names }: { profile: StaffProfile; seenText: string; names: string[] }) {
  const router = useRouter();
  const [name, setName] = useState(profile.name ?? "");
  const [role, setRole] = useState<string>(profile.role ?? "");
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const [photoMissing, setPhotoMissing] = useState(false);
  const isCandidate = profile.status === "candidate";
  const enrollText: string | undefined = ENROLL_TEXT[profile.status as EnrollStatus];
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
        {enrollText ? <p className="self-center font-semibold text-slate-900 sm:col-span-2">{label}</p> : <StaffIdentityFields names={names} name={name} role={role} onName={setName} onRole={setRole} />}
        <div className="flex flex-wrap gap-2">
          {!enrollText && <Button type="submit" disabled={busy} className="h-11">{busy ? "Menyimpan..." : "Simpan"}</Button>}
          <Button type="button" variant="secondary" disabled={busy} className="h-11" onClick={() => setConfirming(true)}>{isCandidate ? "Bukan staf" : "Hapus"}</Button>
        </div>
        <p role="status" className={`text-sm sm:col-span-3 ${message?.error ? "text-red-700" : "text-slate-600"}`}>{message?.text ?? enrollText ?? seenText}</p>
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
