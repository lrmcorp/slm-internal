"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { ConfirmationModal } from "@/components/ui/ConfirmationModal";

type Props = { id: number; title: string; place: string; time: string; lines: string[]; warning: string | null };

export function ShopMomentCard({ id, title, place, time, lines, warning }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const [missing, setMissing] = useState(false);
  const src = `/api/cctv/moments/${id}/photo`;

  async function remove() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/cctv/moments/${id}`, { method: "DELETE" });
      const body = (await response.json().catch(() => null)) as { message?: string } | null;
      if (!response.ok) throw new Error(body?.message || "Foto gagal dihapus.");
      router.refresh();
    } catch (problem) {
      setError(problem instanceof TypeError ? "Tidak ada koneksi. Coba lagi." : (problem as Error).message);
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }

  return (
    <li className="flex min-w-0 flex-col">
      {missing ? (
        <div className="flex aspect-video items-center justify-center border border-slate-200 bg-slate-50 text-sm text-slate-600">Foto tidak ada</div>
      ) : (
        <a href={src} target="_blank" rel="noreferrer">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt={`Foto toko ${title.toLowerCase()}, ${place}, ${time}`} width={640} height={360} loading="lazy" onError={() => setMissing(true)} className="aspect-video w-full border border-slate-200 object-cover" />
        </a>
      )}
      <div className="mt-2 flex items-start justify-between gap-3">
        <div className="min-w-0 text-sm text-slate-700">
          <p className="font-semibold text-slate-900">{title}, {time}</p>
          <p>{place}</p>
          {lines.map((line) => <p key={line} className="tabular-nums">{line}</p>)}
          {warning && <p className="mt-1 font-semibold text-amber-800">{warning}</p>}
          {error && <p role="alert" className="mt-1 text-red-700">{error}</p>}
        </div>
        <Button type="button" variant="secondary" className="h-11 shrink-0" disabled={busy} onClick={() => setConfirming(true)} aria-label={`Hapus foto ${title.toLowerCase()} ${time}`}>Hapus</Button>
      </div>
      <ConfirmationModal isOpen={confirming} onCancel={() => setConfirming(false)} onConfirm={remove} title="Hapus foto ini?" message="Foto dihapus dari server CCTV dan tidak bisa dikembalikan." confirmText="Hapus" cancelText="Batal" variant="danger" isLoading={busy} />
    </li>
  );
}
