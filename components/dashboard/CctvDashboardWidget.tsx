"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { formatJakartaDateTime } from "@/lib/date/jakarta";
import { CctvImageModal } from "@/components/cctv/CctvImageModal";
import { CameraCell } from "@/components/cctv/CctvLivePlayer";
import {
  getConfiguredCameraStreams,
  type CctvCameraStream,
} from "@/lib/cctv/streams";
import type { CctvSystemStatusResponse } from "@/lib/cctv/client";

export interface CctvDashboardSummaryData {
  today: {
    totalPacked: number;
    totalDetections: number;
    totalAnomalies: number;
    totalInProgress?: number;
  };
  recentInProgress?: CctvDashboardSummaryData["recentPacked"];
  /** Label terbaca dan packing selesai, satu baris per nota, terbaru dulu (tanpa batas hari). */
  recentActivity?: Array<CctvDashboardSummaryData["recentPacked"][number] & { status?: "packed" | "label_read" }>;
  updatedAt?: string;
  recentPacked: Array<{
    id: string;
    invoiceNumber?: string | null;
    customerName?: string | null;
    cameraName?: string | null;
    screenshotPhotoUrl?: string | null;
    evidenceUrl?: string | null;
    createdAt: Date | string;
    packingCompletedAt?: Date | string | null;
    salesRecord?: {
      id: string;
      transactionNumber?: string | null;
      customerName: string;
      total: any;
    } | null;
  }>;
  liveSystem?: CctvSystemStatusResponse | {
    status?: string;
    cameras?: Array<{
      id?: number | string;
      name: string;
      status: string;
      fps?: number;
      location?: string;
      fresh?: boolean;
    }>;
  } | null;
  cameraStreams?: CctvCameraStream[];
}

function CctvThumbnail({
  src,
  alt,
  className,
  fallbackSize = "h-9 w-9",
  iconSize = "w-4 h-4",
}: {
  src: string;
  alt: string;
  className?: string;
  fallbackSize?: string;
  iconSize?: string;
}) {
  const [error, setError] = useState(false);

  if (error) {
    return (
      <div className={`flex ${fallbackSize} shrink-0 items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50 text-slate-300`}>
        <svg className={iconSize} fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
        </svg>
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      className={className}
      onError={() => setError(true)}
    />
  );
}

const REFRESH_MS = 20_000;
const LIVE_PREF_KEY = "cctv.dashboard.live";

function readLivePref(): boolean {
  try {
    return window.localStorage.getItem(LIVE_PREF_KEY) !== "off";
  } catch {
    return true;
  }
}

const livePrefListeners = new Set<() => void>();
let livePrefMemory: boolean | null = null;

function saveLivePref(on: boolean) {
  livePrefMemory = on;
  try {
    window.localStorage.setItem(LIVE_PREF_KEY, on ? "on" : "off");
  } catch {
    /* penyimpanan browser tidak tersedia: pilihan hanya berlaku di halaman ini */
  }
  livePrefListeners.forEach((listener) => listener());
}

function subscribeLivePref(listener: () => void) {
  livePrefListeners.add(listener);
  return () => livePrefListeners.delete(listener);
}

const livePrefSnapshot = () => livePrefMemory ?? readLivePref();

/** "baru saja", "5 mnt lalu", "2 jam lalu", atau tanggal untuk yang lebih lama dari sehari. */
export function relativeTime(value: Date | string, now = Date.now()): string {
  const at = new Date(value).getTime();
  const minutes = Math.max(0, Math.round((now - at) / 60_000));
  if (minutes < 1) return "baru saja";
  if (minutes < 60) return `${minutes} mnt lalu`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} jam lalu`;
  return formatJakartaDateTime(value);
}

const jakartaClock = new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });
const jakartaDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" });

/** Jam WIB plus keterangan relatif, mis. "14.47 · 6 jam lalu"; kemarin dan sebelumnya pakai tanggal. */
export function packageTime(value: Date | string, now = Date.now()): string {
  const at = new Date(value);
  if (jakartaDay.format(at) !== jakartaDay.format(new Date(now))) return formatJakartaDateTime(value);
  const relative = relativeTime(value, now);
  return relative === "baru saja" ? `${jakartaClock.format(at)} · baru saja` : `${jakartaClock.format(at)} WIB · ${relative}`;
}

export function CctvDashboardWidget({
  summary: initialSummary,
  cameraStreams,
}: {
  summary: CctvDashboardSummaryData;
  cameraStreams?: CctvCameraStream[];
}) {
  const [summary, setSummary] = useState(initialSummary);
  // Live langsung jalan saat dashboard dibuka; pilihan "Sembunyikan live" diingat di browser ini.
  const showLive = useSyncExternalStore(subscribeLivePref, livePrefSnapshot, () => true);
  const [now, setNow] = useState(() => Date.now());

  const refresh = useCallback(async () => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    try {
      const res = await fetch("/api/cctv/dashboard", { cache: "no-store" });
      const json = await res.json().catch(() => null) as { success?: boolean; data?: CctvDashboardSummaryData } | null;
      if (json?.success && json.data) setSummary(json.data);
    } catch {
      /* jaringan putus sebentar: data terakhir tetap tampil */
    } finally {
      setNow(Date.now());
    }
  }, []);

  useEffect(() => {
    const timer = window.setInterval(refresh, REFRESH_MS);
    const onVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  const toggleLive = () => saveLivePref(!showLive);

  const totalPacked = summary?.today?.totalPacked ?? 0;
  const totalDetections = summary?.today?.totalDetections ?? 0;
  const totalAnomalies = summary?.today?.totalAnomalies ?? 0;
  const totalInProgress = summary?.today?.totalInProgress ?? 0;
  const recentItems = summary?.recentActivity
    ?? [
      ...(summary?.recentInProgress ?? []).map((item) => ({ ...item, status: "label_read" as const })),
      ...(summary?.recentPacked ?? []).map((item) => ({ ...item, status: "packed" as const })),
    ];

  const streams =
    cameraStreams ||
    summary?.cameraStreams ||
    getConfiguredCameraStreams(summary?.liveSystem?.cameras as any);

  // Status per kamera dari sistem CCTV (diperbarui berkala), kalau tidak ada dari daftar stream.
  const cameras = (summary?.liveSystem?.cameras?.length
    ? summary.liveSystem.cameras.map((c) => ({ id: String(c.id ?? c.name), name: c.name, online: c.status === "online" }))
    : streams.map((c) => ({ id: String(c.id), name: c.name, online: c.isOnline })));
  const onlineById = new Map(cameras.map((c) => [c.id, c.online]));
  const liveStreams = streams.map((stream) => ({ ...stream, isOnline: onlineById.get(String(stream.id)) ?? stream.isOnline }));
  const onlineCount = cameras.filter((c) => c.online).length;
  const allOffline = cameras.length > 0 && onlineCount === 0;

  const stats = [
    { label: "Dipacking", value: totalPacked, tone: "text-brand-700" },
    { label: "Sedang dipacking", value: totalInProgress, tone: totalInProgress > 0 ? "text-amber-700" : "text-slate-900" },
    { label: "Deteksi", value: totalDetections, tone: "text-slate-900" },
    { label: "Anomali", value: totalAnomalies, tone: totalAnomalies > 0 ? "text-rose-600" : "text-slate-900", note: totalAnomalies > 0 ? "Perlu ditinjau" : undefined },
  ] as { label: string; value: number; tone: string; note?: string }[];

  return (
    <section className="aj-surface mt-6 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5" aria-labelledby="cctv-dashboard-title">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 items-center gap-2">
          <h3 id="cctv-dashboard-title" className="text-base font-bold tracking-tight text-slate-900">CCTV Meja Packing</h3>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-bold ${
              allOffline ? "border-amber-200 bg-amber-50 text-amber-800" : "border-brand-200 bg-brand-50 text-brand-800"
            }`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${allOffline ? "bg-amber-500" : "bg-brand-600"}`} />
            {cameras.length ? `${onlineCount}/${cameras.length} kamera online` : "Belum ada kamera"}
          </span>
        </div>
        <div className="flex items-center gap-3 text-xs font-bold">
          <button type="button" onClick={toggleLive} aria-expanded={showLive} className="inline-flex min-h-9 items-center text-slate-600 underline-offset-4 hover:underline">
            {showLive ? "Sembunyikan live" : "Tampilkan live"}
          </button>
          <Link href="/cctv-monitoring" className="inline-flex min-h-9 items-center text-slate-600 underline-offset-4 hover:underline">Monitoring</Link>
          <Link href="/reports/cctv" className="inline-flex min-h-9 items-center text-brand-700 underline-offset-4 hover:underline">Laporan →</Link>
        </div>
      </div>

      {/* Live: satu kamera per slide (geser atau pilih nama). Hanya slide yang terlihat yang memutar video. */}
      {showLive && liveStreams.length > 0 && <CameraSlides streams={liveStreams} />}
      {!showLive && cameras.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {cameras.map((camera) => (
            <span key={camera.id} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-semibold text-slate-700">
              <span className={`h-2 w-2 rounded-full ${camera.online ? "bg-brand-500" : "bg-slate-300"}`} />
              {camera.name}
              <span className={camera.online ? "text-brand-700" : "text-slate-500"}>{camera.online ? "Online" : "Offline"}</span>
            </span>
          ))}
        </div>
      )}

      <h4 className="mt-4 text-xs font-bold text-slate-600">Hari ini</h4>
      <dl className="mt-1.5 grid grid-cols-2 divide-slate-200 rounded-xl border border-slate-200 bg-slate-50/70 sm:grid-cols-4 sm:divide-x [&>div:nth-child(-n+2)]:border-b [&>div:nth-child(-n+2)]:border-slate-200 sm:[&>div:nth-child(-n+2)]:border-b-0 [&>div:nth-child(odd)]:border-r [&>div:nth-child(odd)]:border-slate-200 sm:[&>div:nth-child(odd)]:border-r-0">
        {stats.map((stat) => (
          <div key={stat.label} className="flex flex-col justify-between px-2.5 py-2.5 sm:px-3">
            <dt className="text-[11px] font-semibold leading-tight text-slate-500">{stat.label}</dt>
            <dd className={`text-xl font-black tabular-nums ${stat.tone}`}>
              {stat.value}
              {stat.note && <span className="ml-1.5 text-[11px] font-semibold text-rose-600">{stat.note}</span>}
            </dd>
          </div>
        ))}
      </dl>

      <div className="mt-4 border-t border-slate-100 pt-3">
        <div className="mb-2 flex items-baseline justify-between">
          <h4 className="text-xs font-bold text-slate-600">Paket terakhir</h4>
          <span className="text-[11px] text-slate-500">Diperbarui {summary?.updatedAt ? relativeTime(summary.updatedAt, now) : "saat dibuka"}</span>
        </div>

        {recentItems.length > 0 ? (
          <div className="-mx-4 flex snap-x gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0 lg:grid lg:grid-cols-3 lg:overflow-visible">
            {recentItems.map((item) => {
              const photo = item.screenshotPhotoUrl || item.evidenceUrl;
              const sale = item.salesRecord;
              const packed = item.status === "packed";
              return (
                <div key={item.id} className={`relative flex min-h-16 w-64 shrink-0 snap-start items-center gap-2.5 rounded-xl border p-2 lg:w-auto ${packed ? "border-slate-200 bg-slate-50/60" : "border-amber-200 bg-amber-50/60"}`}>
                  {photo ? (
                    <CctvImageModal
                      imageUrl={photo}
                      title={`Paket: #${item.invoiceNumber || "CCTV"}`}
                      subtitle={`${item.cameraName || "Meja Packing"} • ${formatJakartaDateTime(item.createdAt)}`}
                      trigger={
                        <div className="relative z-10 h-11 w-11 shrink-0 cursor-pointer overflow-hidden rounded-lg border border-slate-200 bg-slate-200">
                          <CctvThumbnail src={photo} alt="Foto label" className="h-full w-full object-cover" fallbackSize="h-11 w-11" iconSize="w-5 h-5" />
                        </div>
                      }
                    />
                  ) : (
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-dashed border-slate-200 bg-white text-slate-300" aria-hidden>
                      <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
                      </svg>
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    {sale ? (
                      <Link href={`/penjualan/${sale.id}`} className="block truncate font-mono text-xs font-bold text-brand-700 after:absolute after:inset-0 after:rounded-xl hover:underline">
                        {sale.transactionNumber || item.invoiceNumber || sale.id}
                      </Link>
                    ) : (
                      <p className="truncate font-mono text-xs font-bold text-slate-800">{item.invoiceNumber || "—"}</p>
                    )}
                    <p className="truncate text-[11px] text-slate-600">{sale?.customerName || item.customerName || "Customer Umum"}</p>
                    <p className="truncate text-[10px] text-slate-500">
                      <span className={`mr-1 font-bold ${packed ? "text-brand-700" : "text-amber-700"}`}>{packed ? "Selesai dipacking" : "Label terbaca"} ·</span>
                      {packageTime(item.createdAt, now)}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="text-xs text-slate-500">Belum ada label yang terbaca kamera.</p>
        )}
      </div>
    </section>
  );
}

/** Kamera sebagai slide: tab nama di atas, geser ke samping di HP; di layar lebar dua kamera berdampingan. */
function CameraSlides({ streams }: { streams: CctvCameraStream[] }) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [current, setCurrent] = useState(0);

  const onScroll = () => {
    const track = trackRef.current;
    if (!track) return;
    const slide = track.firstElementChild as HTMLElement | null;
    const width = slide ? slide.getBoundingClientRect().width : track.clientWidth;
    if (width > 0) setCurrent(Math.min(streams.length - 1, Math.round(track.scrollLeft / width)));
  };

  const goTo = (index: number) => {
    const track = trackRef.current;
    const slide = track?.children[index] as HTMLElement | undefined;
    if (track && slide) track.scrollTo({ left: slide.offsetLeft - track.offsetLeft, behavior: "smooth" });
    setCurrent(index);
  };

  return (
    <div className="mt-3">
      <div role="tablist" aria-label="Pilih kamera" className="flex gap-1.5 overflow-x-auto pb-2">
        {streams.map((camera, index) => (
          <button
            key={camera.id}
            type="button"
            role="tab"
            aria-selected={index === current}
            onClick={() => goTo(index)}
            className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold ${
              index === current ? "border-brand-700 bg-brand-700 text-white" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            <span className={`h-2 w-2 rounded-full ${camera.isOnline ? "bg-emerald-500" : "bg-slate-400"}`} aria-hidden />
            {camera.name}
            <span className="sr-only">{camera.isOnline ? "online" : "offline"}</span>
          </button>
        ))}
      </div>
      <div
        ref={trackRef}
        onScroll={onScroll}
        className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-smooth px-4 sm:mx-0 sm:px-0"
      >
        {streams.map((camera, index) => (
          <div key={camera.id} className="w-full shrink-0 snap-center lg:w-[calc(50%-0.375rem)]">
            {/* Hanya slide di sekitar yang tampil: membuka 16 video sekaligus membebani relay yang dipakai scan QR. */}
            {index >= current - 1 && index <= current + 2 ? (
              <CameraCell camera={camera} autoPlay={true} compact minimal />
            ) : (
              <div className="aspect-video rounded-xl bg-slate-100" />
            )}
          </div>
        ))}
      </div>
      {streams.length > 1 && (
        <p className="mt-1.5 text-center text-[11px] text-slate-500 lg:hidden">Geser untuk kamera lain · {current + 1}/{streams.length}</p>
      )}
    </div>
  );
}
