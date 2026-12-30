"use client";

import { useEffect, useState } from "react";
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

const post = (body: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** Menu Pembayaran: Admin mengonfirmasi, nota hilang dari daftar. */
export function ConfirmPaidButton({ saleIds }: { saleIds: string[] }) {
  const { busy, error, run } = useAction();
  return (
    <span className="inline-flex shrink-0 flex-col items-end gap-1">
      <button type="button" disabled={busy} onClick={() => run("/api/bank-notifications/confirm-paid", post({ saleIds }))} className={`${button} bg-brand-700 text-white`}>
        {busy ? "Menyimpan..." : "Konfirmasi"}
      </button>
      {error && <span role="alert" className="text-xs text-red-700">{error}</span>}
    </span>
  );
}

/** Menu Pembayaran: finalkan draft yang sudah dibayar tanpa membuka form; sekaligus konfirmasi. */
export function PublishDraftButton({ saleIds }: { saleIds: string[] }) {
  const { busy, error, run } = useAction();
  return (
    <span className="inline-flex shrink-0 flex-col items-end gap-1">
      <button type="button" disabled={busy} onClick={() => run("/api/bank-notifications/publish-draft", post({ saleIds }))} className={`${button} border border-brand-700 bg-white text-brand-800`}>
        {busy ? "Mempublish..." : "Publish"}
      </button>
      {error && <span role="alert" className="max-w-56 text-right text-xs text-red-700">{error}</span>}
    </span>
  );
}

/** Tab Belum dibayar: Admin memotret/memilih bukti transfer untuk nota satu customer. */
export function UploadProofButton({ saleIds, again }: { saleIds: string[]; again?: boolean }) {
  const { busy, error, run } = useAction();
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const working = busy || uploading;
  return (
    <span className="inline-flex shrink-0 flex-col items-end gap-1">
      <label className={`${button} cursor-pointer border border-brand-700 bg-white text-brand-800 ${working ? "pointer-events-none opacity-60" : ""}`}>
        {uploading ? "Mengunggah..." : busy ? "Menyimpan..." : again ? "Ganti bukti" : "Upload bukti"}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp,application/pdf"
          className="sr-only"
          disabled={working}
          onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            setUploadError(null);
            setUploading(true);
            let url = "";
            try {
              const body = new FormData();
              body.append("file", file);
              const res = await fetch("/api/upload", { method: "POST", body });
              const json = await res.json().catch(() => null) as { success?: boolean; message?: string; data?: { url?: string } } | null;
              if (!res.ok || !json?.success || !json.data?.url) {
                setUploadError(json?.message || "Bukti bayar gagal diunggah. Coba lagi.");
                return;
              }
              url = json.data.url;
            } finally {
              setUploading(false);
            }
            await run("/api/bank-notifications/proof", post({ saleIds, url }));
          }}
        />
      </label>
      {(uploadError || error) && <span role="alert" className="max-w-56 text-right text-xs text-red-700">{uploadError || error}</span>}
    </span>
  );
}

/** Tab Belum dibayar: Owner menyetujui atau menolak bukti bayar dari Admin. */
export function ReviewProofButtons({ saleIds }: { saleIds: string[] }) {
  const { busy, error, run } = useAction();
  return (
    <span className="inline-flex shrink-0 flex-col items-end gap-1">
      <span className="flex gap-2">
        <button type="button" disabled={busy} onClick={() => { if (confirm("Tolak bukti bayar ini?")) void run("/api/bank-notifications/proof/review", post({ saleIds, approve: false })); }} className={`${button} border border-slate-300 bg-white text-slate-800`}>
          Tolak
        </button>
        <button type="button" disabled={busy} onClick={() => run("/api/bank-notifications/proof/review", post({ saleIds, approve: true }))} className={`${button} bg-brand-700 text-white`}>
          {busy ? "Menyimpan..." : "Setujui"}
        </button>
      </span>
      {error && <span role="alert" className="max-w-56 text-right text-xs text-red-700">{error}</span>}
    </span>
  );
}

export type CandidateOption = { id: string; label: string };

/** Pilih nota dari kandidat, ketik nomor nota, atau abaikan. */
export function MatchControls({ id, candidates }: { id: string; candidates: CandidateOption[] }) {
  const { busy, error, run } = useAction();
  const [sale, setSale] = useState("");
  const url = `/api/bank-notifications/${id}`;
  return (
    <div className="space-y-2">
      {candidates.length > 0 && (
        <ul className="space-y-2">
          {candidates.map((c) => (
            <li key={c.id}>
              <button type="button" disabled={busy} onClick={() => run(url, post({ action: "match", sale: c.id }))} className={`${button} w-full border border-slate-300 bg-white text-left text-slate-900 hover:border-brand-600`}>
                {c.label}
              </button>
            </li>
          ))}
        </ul>
      )}
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (sale.trim()) void run(url, post({ action: "match", sale })); }}>
        <label className="sr-only" htmlFor={`nota-${id}`}>Nomor nota</label>
        <input id={`nota-${id}`} value={sale} onChange={(e) => setSale(e.target.value)} placeholder="Nomor nota, mis. W-1228-001" autoComplete="off" className="min-h-11 min-w-0 flex-1 rounded-lg border border-slate-300 px-3 text-sm" />
        <button type="submit" disabled={busy || !sale.trim()} className={`${button} bg-brand-700 text-white`}>Pasangkan</button>
        <button type="button" disabled={busy} onClick={() => run(url, post({ action: "ignore" }))} className={`${button} border border-slate-300 bg-white text-slate-700`}>Bukan penjualan</button>
      </form>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  );
}

export function ReopenButton({ id, label }: { id: string; label: string }) {
  const { busy, error, run } = useAction();
  return (
    <span className="inline-flex flex-col items-end">
      <button type="button" disabled={busy} onClick={() => run(`/api/bank-notifications/${id}`, post({ action: "reopen" }))} className={`${button} border border-slate-300 bg-white text-slate-700`}>{label}</button>
      {error && <span role="alert" className="text-xs text-red-700">{error}</span>}
    </span>
  );
}

export function RevokeDeviceButton({ id, name }: { id: string; name: string }) {
  const { busy, error, run } = useAction();
  return (
    <span className="inline-flex flex-col items-end">
      <button type="button" disabled={busy} onClick={() => { if (window.confirm(`Cabut akses ${name}? Notifikasi dari HP itu tidak diterima lagi.`)) void run(`/api/bank-notifications/devices/${id}`, { method: "DELETE" }); }} className={`${button} border border-red-300 bg-white text-red-700`}>Cabut</button>
      {error && <span role="alert" className="text-xs text-red-700">{error}</span>}
    </span>
  );
}

type AndroidBridge = {
  setBankToken?: (token: string, url: string, packages: string) => void;
  openNotificationAccess?: () => void;
  openStockAppInfo?: () => void;
  bankStatus?: () => string;
};

/** Hanya tampil di aplikasi Android SLM 2.5 ke atas: hubungkan HP ini dan buka izin akses notifikasi. */
export function LinkThisPhone({ endpoint = "/api/bank-notifications/devices", askName = true, onReadyChange }: { endpoint?: string; askName?: boolean; onReadyChange?: (ready: boolean) => void } = {}) {
  const { busy, error, run } = useAction();
  const [name, setName] = useState("HP Owner");
  const [done, setDone] = useState<string | null>(null);
  const [bridge, setBridge] = useState<AndroidBridge | null>(null);
  const [status, setStatus] = useState<{ linked?: boolean; access?: boolean }>({});
  useEffect(() => {
    const found = (window as unknown as { SLMAndroid?: AndroidBridge }).SLMAndroid;
    if (!found?.setBankToken) return;
    const read = () => { try { setStatus(JSON.parse(found.bankStatus?.() ?? "{}")); } catch { setStatus({}); } };
    const timer = window.setTimeout(() => { setBridge(found); read(); }, 0);
    // Setelah kembali dari layar izin Android, status diperbarui.
    document.addEventListener("visibilitychange", read);
    return () => { window.clearTimeout(timer); document.removeEventListener("visibilitychange", read); };
  }, []);
  const ready = Boolean(bridge && status.linked && status.access);
  useEffect(() => { onReadyChange?.(ready); }, [ready, onReadyChange]);
  if (!bridge?.setBankToken) {
    return <p className="text-sm text-slate-700">Buka halaman ini dari <strong>aplikasi Android SLM versi 2.5</strong> di HP yang menerima notifikasi myBCA, lalu tekan Hubungkan HP ini. Disarankan login di HP itu dengan akun khusus <strong>HP Notifikasi Bank</strong>, bukan akun Owner.</p>;
  }
  async function link() {
    const json = await run(endpoint, post({ name }));
    if (!json?.data?.token) return;
    bridge!.setBankToken!(json.data.token, `${window.location.origin}/api/bank-notifications/ingest`, (json.data.packages as string[]).join(","));
    setDone("HP terhubung. Sekarang izinkan akses notifikasi untuk SLM.");
    bridge!.openNotificationAccess?.();
  }
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-800">
        HP ini: {status.linked ? "terhubung" : "belum terhubung"} · Akses notifikasi: {status.access ? "diizinkan" : <strong className="text-red-700">belum diizinkan</strong>}
      </p>
      <div className="flex flex-wrap gap-2">
        {askName && (
          <>
            <label className="sr-only" htmlFor="nama-hp">Nama HP</label>
            <input id="nama-hp" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} className="min-h-11 min-w-0 flex-1 rounded-lg border border-slate-300 px-3 text-sm" />
          </>
        )}
        {!(status.linked && status.access) && <button type="button" disabled={busy || !name.trim()} onClick={link} className={`${button} bg-brand-700 text-white`}>{status.linked ? "Hubungkan ulang" : "Hubungkan HP ini"}</button>}
        {status.linked && !status.access && <button type="button" onClick={() => bridge.openNotificationAccess?.()} className={`${button} border border-slate-300 bg-white text-slate-800`}>Buka izin notifikasi</button>}
        {status.linked && !status.access && bridge.openStockAppInfo && <button type="button" onClick={() => bridge.openStockAppInfo?.()} className={`${button} border border-slate-300 bg-white text-slate-800`}>SLM abu? Buka info aplikasi</button>}
      </div>
      {status.linked && !status.access && bridge.openStockAppInfo && (
        <p className="text-xs leading-5 text-slate-700">Kalau SLM abu di daftar izin: ketuk SLM yang abu itu sekali dan tekan OK, kembali ke sini, tekan <strong>SLM abu? Buka info aplikasi</strong>, lalu tekan titik tiga di kanan atas dan pilih <strong>Allow restricted settings</strong>.</p>
      )}
      {status.linked && status.access ? (
        <p role="status" className="text-sm font-semibold text-emerald-800">Siap. Notifikasi uang masuk myBCA akan diteruskan otomatis.</p>
      ) : done && <p role="status" className="text-sm text-emerald-800">{done}</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  );
}

/**
 * Isi halaman /hp-bank. Begitu HP terhubung dan akses notifikasi diizinkan, layar dibiarkan kosong.
 * Kalau Owner mencabut HP atau izin notifikasi dimatikan, tombol pemasangan muncul lagi dengan sendirinya.
 */
type BankDiag = { connectedAt?: number; seenAt?: number; sentAt?: number; lastCode?: number; queue?: number };

const clock = (ms?: number) => (ms ? new Date(ms).toLocaleString("id-ID", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "belum pernah");

/** Baris status kecil di layar kosong HP bank (SLM 2.6 ke atas): jam saja, tanpa nominal atau isi notifikasi. */
function BankDiagLine() {
  const [diag, setDiag] = useState<BankDiag | null>(null);
  useEffect(() => {
    const bridge = (window as unknown as { SLMAndroid?: AndroidBridge }).SLMAndroid;
    const read = () => { try { setDiag(JSON.parse(bridge?.bankStatus?.() ?? "{}")); } catch { setDiag(null); } };
    const first = window.setTimeout(read, 0);
    const timer = window.setInterval(read, 5000);
    return () => { window.clearTimeout(first); window.clearInterval(timer); };
  }, []);
  if (!diag || diag.connectedAt === undefined) return null;
  const code = diag.lastCode ?? 0;
  const server = code === 0 ? "belum dicoba" : code >= 200 && code < 300 ? "tersambung" : code < 0 ? "tidak ada internet ke server" : `ditolak (${code})`;
  return (
    <p className="fixed inset-x-0 bottom-0 px-4 pb-4 text-center text-xs leading-5 text-slate-500">
      Pembaca notifikasi: {diag.connectedAt ? "aktif" : <strong className="text-red-700">mati, buka ulang aplikasi</strong>}
      <br />Notifikasi bank terakhir terbaca: {clock(diag.seenAt)}
      <br />Terakhir terkirim: {clock(diag.sentAt)} · Server: {server}{diag.queue ? ` · antre ${diag.queue}` : ""}
    </p>
  );
}

export function HpBankScreen({ logout }: { logout: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  return (
    <main className={ready ? "min-h-screen bg-white" : "mx-auto flex min-h-screen max-w-md flex-col justify-center gap-5 px-5 py-10"}>
      {ready && <h1 className="sr-only">HP Notifikasi Bank siap</h1>}
      {ready && <BankDiagLine />}
      {!ready && (
        <>
          <h1 className="text-xl font-bold text-slate-900">HP Notifikasi Bank</h1>
          <p className="text-sm text-slate-700">HP ini hanya meneruskan notifikasi uang masuk myBCA ke SLM. Akun ini tidak bisa membuka penjualan, omset, atau data lain.</p>
        </>
      )}
      <div className={ready ? "hidden" : undefined}>
        <LinkThisPhone endpoint="/api/bank-notifications/self-link" askName={false} onReadyChange={setReady} />
      </div>
      {!ready && (
        <>
          <p className="text-xs text-slate-600">Setelah terhubung dan akses notifikasi diizinkan, layar ini jadi kosong dan aplikasi boleh ditutup. Kalau HP hilang, Owner cukup menekan Cabut di halaman Uang Masuk Bank.</p>
          {logout}
        </>
      )}
    </main>
  );
}
