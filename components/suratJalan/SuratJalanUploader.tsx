"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

/** Perkecil foto HP (bisa >5 MB) jadi JPEG ±1800 px supaya cepat diunggah dan tetap terbaca AI. */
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

export function SuratJalanUploader() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [result, setResult] = useState<{ tone: "ok" | "warn" | "error"; text: string } | null>(null);

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    const list = Array.from(files);
    const counts = { cocok: 0, cek: 0, gagal: 0 };
    let lastId: string | null = null;
    setResult(null);
    for (let index = 0; index < list.length; index += 1) {
      const original = list[index];
      setProgress(list.length > 1 ? `Membaca foto ${index + 1} dari ${list.length}…` : "Membaca foto…");
      const form = new FormData();
      form.append("file", await shrink(original));
      const response = await fetch("/api/surat-jalan", { method: "POST", body: form }).catch(() => null);
      const body = await response?.json().catch(() => null);
      if (response?.ok && body?.success) lastId = body.data.id;
      if (!response?.ok || !body?.success) counts.gagal += 1;
      else if (body.data.status === "cocok") counts.cocok += 1;
      else counts.cek += 1;
    }
    setProgress(null);
    if (input.current) input.current.value = "";
    const parts = [counts.cocok && `${counts.cocok} cocok`, counts.cek && `${counts.cek} perlu dicek`, counts.gagal && `${counts.gagal} gagal diunggah`].filter(Boolean);
    setResult({ tone: counts.gagal ? "error" : counts.cek ? "warn" : "ok", text: `Tersimpan: ${parts.join(", ")}.` });
    // Satu foto: langsung tampilkan untuk dipilih notanya. Beberapa foto: buka tab Perlu dicek.
    if (list.length === 1 && lastId) router.push(`/penjualan/surat-jalan?baru=${lastId}`);
    else router.push("/penjualan/surat-jalan");
    router.refresh();
  }

  const tone = { ok: "text-emerald-800", warn: "text-amber-900", error: "text-red-700" };
  return (
    <div className="mb-5">
      <label className={`flex min-h-14 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-brand-700 px-5 text-base font-semibold text-white hover:bg-brand-800 focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-700 sm:inline-flex sm:w-auto ${progress ? "pointer-events-none opacity-70" : ""}`}>
        <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></svg>
        {progress ?? "Foto surat jalan"}
        <input ref={input} type="file" accept="image/*" capture="environment" multiple className="sr-only" disabled={Boolean(progress)} onChange={(event) => upload(event.target.files)} />
      </label>
      <p aria-live="polite" className={`mt-2 text-sm ${result ? tone[result.tone] : "text-slate-700"}`}>
        {result?.text ?? "Satu foto per surat jalan. Bisa pilih beberapa foto sekaligus dari galeri."}
      </p>
    </div>
  );
}
