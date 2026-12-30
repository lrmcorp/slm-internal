"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { StaffIdentityFields } from "@/components/cctv/StaffIdentityFields";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

/** Foto HP dikecilkan di browser; penulisan ulang ini juga membuang lokasi GPS dari foto. */
async function shrinkPhoto(file: File): Promise<Blob> {
  const image = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, 1280 / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("kosong"))), "image/jpeg", 0.9));
}

export function StaffEnrollForm({ names }: { names: string[] }) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);

  async function save(event: FormEvent) {
    event.preventDefault();
    const file = fileRef.current?.files?.[0];
    if (!file) return;
    setBusy(true);
    setMessage(null);
    try {
      const body = new FormData();
      body.set("name", name);
      body.set("role", role);
      body.set("photo", await shrinkPhoto(file).catch(() => { throw new Error("Foto tidak bisa dibuka. Pakai foto JPG atau PNG."); }), "wajah.jpg");
      const response = await fetch("/api/cctv/staff", { method: "POST", body });
      const reply = (await response.json().catch(() => null)) as { message?: string } | null;
      if (!response.ok) throw new Error(reply?.message || "Gagal menyimpan. Coba lagi.");
      setMessage({ error: false, text: `Foto ${name.trim()} terkirim. Hasilnya muncul di daftar staf, muat ulang sekitar 1 menit lagi.` });
      setName("");
      setRole("");
      setRound((n) => n + 1);
      if (fileRef.current) fileRef.current.value = "";
      router.refresh();
    } catch (error) {
      setMessage({ error: true, text: error instanceof TypeError ? "Tidak ada koneksi. Coba lagi." : (error as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="grid gap-3 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_10rem] sm:px-6 lg:grid-cols-[minmax(0,1fr)_10rem_minmax(0,1fr)_auto] lg:items-end">
      <StaffIdentityFields key={round} names={names} name={name} role={role} onName={setName} onRole={setRole} />
      <label className="min-w-0 text-sm font-semibold text-slate-700">
        Foto wajah
        <Input ref={fileRef} type="file" accept="image/*" required className="mt-1 min-h-11" />
      </label>
      <Button type="submit" disabled={busy} className="h-11 self-end">{busy ? "Mengirim..." : "Daftarkan"}</Button>
      <p role="status" className={`text-sm sm:col-span-2 lg:col-span-4 ${message?.error ? "text-red-700" : "text-slate-600"}`}>
        {message?.text ?? "Satu orang per foto, menghadap kamera, wajah terang dan tidak tertutup masker."}
      </p>
    </form>
  );
}
