import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/cctv/client", async (original) => ({
  ...(await original<typeof import("@/lib/cctv/client")>()),
  getCctvSystemStatus: vi.fn().mockResolvedValue(null),
}));

import { prisma } from "@/lib/db/prisma";
import { getCctvDashboardSummary, getCctvOutboundReport, getCctvStats, listCctvDetectionsPaginated } from "@/lib/cctv/store";
import { CctvCameraStatus } from "@/components/cctv/CctvCameraStatus";
import { CctvStatsCards } from "@/components/cctv/CctvStatsCards";

const mark = `SAMA-${Date.now()}`;
const log = (suffix: string, data: Record<string, unknown>) =>
  prisma.cctvDetectionLog.create({ data: { invoiceNumber: `${mark}-${suffix}`, matchStatus: "matched", ...data } });

afterEach(() => vi.useRealTimers());
afterAll(() => prisma.cctvDetectionLog.deleteMany({ where: { invoiceNumber: { startsWith: mark } } }));

describe("Paket selesai dihitung sama di semua halaman CCTV", () => {
  it("scan QR yang selesai packing ikut terhitung, satu kali per nota", async () => {
    // "Hari ini" dipindah ke tanggal yang tidak dipakai tes lain, karena hitungannya mencakup seluruh database.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2031-03-05T05:00:00Z") });
    const before = { stats: await getCctvStats(), dashboard: await getCctvDashboardSummary() };
    const now = new Date();
    await log("A", { eventType: "invoice_captured", packingStatus: "completed", firstSeenAt: now, packingCompletedAt: now });
    await log("B", { eventType: "invoice_captured", packingStatus: "completed", firstSeenAt: now, packingCompletedAt: now });
    await log("B", { eventType: "packing_completed", firstSeenAt: now, packingCompletedAt: now });
    await log("C", { eventType: "invoice_captured", packingStatus: "in_progress", firstSeenAt: now });
    await log("D", { eventType: "camera_offline", matchStatus: "review", firstSeenAt: now });

    const [stats, dashboard, report, filtered] = await Promise.all([
      getCctvStats(),
      getCctvDashboardSummary(),
      getCctvOutboundReport({ search: mark }),
      listCctvDetectionsPaginated({ search: mark, eventType: "packing_completed" }),
    ]);
    expect(stats.today.totalPacked - before.stats.today.totalPacked).toBe(2);
    expect(dashboard.today.totalPacked - before.dashboard.today.totalPacked).toBe(2);
    expect(report.total).toBe(2);
    expect(report.items.map((item) => item.invoiceNumber).sort()).toEqual([`${mark}-A`, `${mark}-B`]);
    expect(filtered.items.map((item) => item.invoiceNumber)).not.toContain(`${mark}-C`);
    // Kamera offline bukan label yang terbaca.
    expect(stats.today.totalDetections - before.stats.today.totalDetections).toBe(4);
  }, 20000);

  it("paket terbaru di atas dan halaman berikutnya tidak mengulang nota", async () => {
    const day = 24 * 60 * 60 * 1000;
    for (let i = 0; i < 7; i++) {
      const at = new Date(Date.now() - (i + 1) * day);
      await log(`H${i}`, { eventType: i % 2 ? "packing_completed" : "invoice_captured", packingCompletedAt: at, firstSeenAt: at });
    }
    const first = await getCctvOutboundReport({ search: `${mark}-H`, pageSize: 5 });
    const second = await getCctvOutboundReport({ search: `${mark}-H`, pageSize: 5, page: 2 });
    expect([...first.items, ...second.items].map((item) => item.invoiceNumber)).toEqual([0, 1, 2, 3, 4, 5, 6].map((i) => `${mark}-H${i}`));
    expect(first.totalPages).toBe(2);
  }, 20000);
});

describe("Status server dan kamera dipisah", () => {
  const today = { totalDetections: 0, totalPacked: 0, totalAnomalies: 0, byStore: {}, byCamera: { "Camera 14": 3 } };
  const cameras = [
    { id: 1, name: "Camera 14", status: "offline" as const, last_frame_at: "2026-12-28T05:49:00+00:00" },
    { id: 2, name: "Camera 13", status: "offline" as const },
  ];

  it("server terhubung tetapi semua kamera offline", () => {
    const html = renderToStaticMarkup(<CctvCameraStatus liveSystem={{ status: "healthy", cameras }} />);
    expect(html).toContain("Server CCTV terhubung");
    expect(html).toContain("Semua kamera offline");
    expect(html).toMatch(/Gambar terakhir [^<]*12[.:]49/);
    expect(html).toContain("Jam gambar terakhir belum tersedia");
    expect(renderToStaticMarkup(<CctvStatsCards stats={{ today, liveSystem: { status: "healthy", cameras } }} />)).toContain("dari 2");
  });

  it("server tidak menjawab: kamera tidak dianggap aktif", () => {
    expect(renderToStaticMarkup(<CctvCameraStatus liveSystem={null} />)).toContain("Status kamera tidak diketahui");
    const card = renderToStaticMarkup(<CctvStatsCards stats={{ today, liveSystem: null }} />);
    expect(card).toContain("Server CCTV tidak menjawab");
    expect(card).not.toContain("terhubung<");
  });
});
