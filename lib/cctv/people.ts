import "server-only";

import { CCTV_BASE_URL, CCTV_TOKEN } from "@/lib/cctv/client";
import type { PeopleReport, StaffProfile } from "@/lib/cctv/peopleFormat";
import type { ShopMoment } from "@/lib/cctv/shopMoments";

/** Panggilan ke server CCTV yang meneruskan status aslinya; null berarti server tidak terjangkau. */
export async function cctvPeopleRequest(path: string, init: RequestInit = {}): Promise<Response | null> {
  const base = CCTV_BASE_URL.replace(/\/+$/, "");
  if (!base || !CCTV_TOKEN) return null;
  try {
    return await fetch(`${base}/api/v1/slm/people/${path}`, {
      ...init,
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
      headers: { Accept: "application/json", "X-SLM-Token": CCTV_TOKEN, Authorization: `Bearer ${CCTV_TOKEN}`, ...(init.headers || {}) },
    });
  } catch (error) {
    console.error("[cctv] laporan staf tidak terjangkau:", error instanceof Error ? error.message : error);
    return null;
  }
}

async function readJson<T>(path: string): Promise<T | null> {
  const response = await cctvPeopleRequest(path);
  return response?.ok ? ((await response.json().catch(() => null)) as T | null) : null;
}

export const getPeopleReport = (from: string, to: string) => readJson<PeopleReport>(`report?from=${from}&to=${to}`);

export async function listShopMoments(from: string, to: string): Promise<ShopMoment[] | null> {
  return (await readJson<{ moments: ShopMoment[] }>(`moments?from=${from}&to=${to}`))?.moments ?? null;
}

export async function listStaffProfiles(): Promise<StaffProfile[] | null> {
  return (await readJson<{ staff: StaffProfile[] }>("staff"))?.staff ?? null;
}
