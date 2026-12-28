import "server-only";

import { timingSafeEqual } from "node:crypto";

/** Alamat server CCTV dan tokennya hanya dari env server (.env), tidak pernah ditulis di kode. */
export const CCTV_BASE_URL = (process.env.CCTV_BASE_URL || "").trim();

export const CCTV_TOKEN = (
  process.env.SLM_API_TOKEN ||
  process.env.CCTV_API_TOKEN ||
  process.env.CCTV_INTEGRATION_TOKEN ||
  ""
).trim();

/** Token label CCTV (sinkron/lookup label); bila tidak diatur, sama dengan token CCTV utama. */
export const CCTV_LABEL_TOKEN = (process.env.CCTV_INTEGRATION_TOKEN || CCTV_TOKEN).trim();

/** Bandingkan token dari permintaan. Token kosong (env belum diisi) selalu ditolak. */
export function matchesToken(candidate: string | null | undefined, expected: string = CCTV_TOKEN): boolean {
  if (!expected || !candidate) return false;
  const a = Buffer.from(candidate);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface CctvInvoiceResponse {
  found: boolean;
  invoice_number: string;
  customer_name?: string;
  store_source?: string;
  packing_status?: "completed" | "in_progress" | string;
  review_status?: string;
  slm_status?: string;
  slm_sync_status?: string;
  slm_reference?: string;
  first_seen_at?: string;
  packing_completed_at?: string;
  evidence_url?: string;
  camera_name?: string;
  confidence?: number;
  message?: string;
}

export interface CctvCameraStatus {
  id: number | string;
  name: string;
  location?: string;
  status: "online" | "offline";
  detector_ready: boolean;
  last_seen_at?: string;
  lastSeenAt?: string;
  /** last_seen_at ikut maju saat kamera offline; jam ini hanya maju kalau ada gambar. */
  last_frame_at?: string | null;
  fresh: boolean;
  fps?: number;
}

export interface CctvSystemStatusResponse {
  status: string;
  cctv_time: string;
  cameras: CctvCameraStatus[];
  totals_today: {
    packed_invoices: number;
    active_anomalies: number;
    offline_cameras: number;
  };
}

export interface CctvPackingSummaryResponse {
  date: string;
  total_packed: number;
  by_store: Record<string, number>;
  by_camera: Record<string, number>;
}

async function cctvFetch<T>(endpoint: string, options?: RequestInit): Promise<T | null> {
  const url = `${CCTV_BASE_URL.replace(/\/+$/, "")}/${endpoint.replace(/^\/+/, "")}`;
  try {
    const res = await fetch(url, {
      signal: options?.signal || AbortSignal.timeout(6000),
      ...options,
      headers: {
        Authorization: `Bearer ${CCTV_TOKEN}`,
        "X-CCTV-Token": CCTV_TOKEN,
        Accept: "application/json",
        ...(options?.headers || {}),
      },
      next: { revalidate: 0 },
    });

    if (!res.ok) {
      if (res.status === 404) return null;
      console.warn(`CCTV API Error [${res.status}]: ${url}`);
      return null;
    }

    return (await res.json()) as T;
  } catch (error) {
    console.error(`Failed to connect to CCTV SLM at ${url}:`, error);
    return null;
  }
}

/**
 * Cek status rekaman dan packing invoice di CCTV SLM
 */
export async function getCctvInvoiceStatus(
  invoiceNumber: string
): Promise<CctvInvoiceResponse | null> {
  if (!invoiceNumber || !invoiceNumber.trim()) return null;
  return cctvFetch<CctvInvoiceResponse>(
    `api/v1/slm/invoices/${encodeURIComponent(invoiceNumber.trim())}`
  );
}

/**
 * Cek kesehatan server, kamera, dan total packing hari ini di CCTV SLM
 */
export async function getCctvSystemStatus(): Promise<CctvSystemStatusResponse | null> {
  return cctvFetch<CctvSystemStatusResponse>("api/v1/slm/status");
}

/**
 * Ambil rekap harian aktivitas packing dari CCTV SLM
 */
export async function getCctvPackingSummary(date?: string): Promise<CctvPackingSummaryResponse | null> {
  const query = date ? `?date=${encodeURIComponent(date)}` : "";
  return cctvFetch<CctvPackingSummaryResponse>(`api/v1/slm/packing/summary${query}`);
}

/**
 * Mengambil timestamp fisik penangkapan gambar bukti dari header Last-Modified server CCTV.
 */
export async function fetchSnapshotCaptureDate(
  evidenceUrl?: string | null,
  labelId?: number | string | null
): Promise<Date | null> {
  let targetUrl: string | null = null;
  if (evidenceUrl && typeof evidenceUrl === "string") {
    const trimmed = evidenceUrl.trim();
    if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
      targetUrl = trimmed;
    } else if (trimmed.startsWith("/")) {
      targetUrl = `${CCTV_BASE_URL.replace(/\/+$/, "")}/${trimmed.replace(/^\/+/, "")}`;
    }
  }

  if (!targetUrl && labelId) {
    targetUrl = `${CCTV_BASE_URL.replace(/\/+$/, "")}/api/v1/slm/evidence/label-snapshot/${labelId}`;
  }

  if (!targetUrl) return null;

  try {
    const parsed = new URL(targetUrl);
    // Kunci hanya dikirim ke server CCTV sendiri.
    if (parsed.host !== new URL(CCTV_BASE_URL).host) return null;
    parsed.searchParams.set("token", CCTV_TOKEN);
    const res = await fetch(parsed.toString(), {
      method: "HEAD",
      headers: {
        Authorization: `Bearer ${CCTV_TOKEN}`,
        "X-CCTV-Token": CCTV_TOKEN,
        "X-SLM-Token": CCTV_TOKEN,
      },
      signal: AbortSignal.timeout(1500),
    });

    if (res.ok) {
      const lastModified = res.headers.get("last-modified");
      if (lastModified) {
        const d = new Date(lastModified);
        if (!isNaN(d.getTime())) {
          return d;
        }
      }
    }
  } catch {
    // Non-blocking fallback
  }

  return null;
}

