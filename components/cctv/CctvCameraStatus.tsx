import { formatJakartaDateTime } from "@/lib/date/jakarta";

export interface CctvLiveSystem {
  status: string;
  cameras: Array<{
    id: number | string;
    name: string;
    status: "online" | "offline";
    /** Jam gambar terakhir yang diterima server CCTV; kosong kalau server CCTV versi lama. */
    last_frame_at?: string | null;
  }>;
}

/** Server dan kamera dilaporkan terpisah: server bisa terhubung sementara semua kamera mati. */
export function CctvCameraStatus({ liveSystem }: { liveSystem?: CctvLiveSystem | null }) {
  const cameras = liveSystem?.cameras ?? [];
  const allOffline = cameras.length > 0 && cameras.every((camera) => camera.status !== "online");

  return (
    <section className="mb-6 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5" aria-labelledby="status-kamera">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="status-kamera" className="text-sm font-bold text-slate-900">Status server dan kamera</h3>
        <p className={`text-xs font-bold ${liveSystem ? "text-brand-700" : "text-rose-700"}`}>
          {liveSystem ? "Server CCTV terhubung" : "Server CCTV tidak menjawab"}
        </p>
      </div>

      {!liveSystem && (
        <p className="mt-2 text-xs text-slate-600">Status kamera tidak diketahui. Muat ulang halaman ini beberapa saat lagi.</p>
      )}
      {allOffline && (
        <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Semua kamera offline. Cek PC toko: harus menyala, tersambung internet, dan Tailscale aktif.
        </p>
      )}
      {liveSystem && cameras.length === 0 && <p className="mt-2 text-xs text-slate-600">Belum ada kamera terdaftar di server CCTV.</p>}

      {cameras.length > 0 && (
        <ul className="mt-3 divide-y divide-slate-100">
          {cameras.map((camera) => {
            const online = camera.status === "online";
            return (
              <li key={camera.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2 text-xs">
                <span className="font-semibold text-slate-800">
                  {camera.name}{" "}
                  <span className={`ml-1 font-bold ${online ? "text-brand-700" : "text-amber-800"}`}>{online ? "Online" : "Offline"}</span>
                </span>
                <span className="tabular-nums text-slate-600">
                  {camera.last_frame_at ? `Gambar terakhir ${formatJakartaDateTime(camera.last_frame_at)}` : "Jam gambar terakhir belum tersedia"}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
