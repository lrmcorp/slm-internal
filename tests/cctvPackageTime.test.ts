import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const { packageTime } = await import("@/components/dashboard/CctvDashboardWidget");

describe("waktu paket terakhir", () => {
  const now = Date.parse("2026-12-02T14:06:00Z"); // 21.06 WIB
  it("hari ini: jam WIB dan keterangan relatif", () => {
    expect(packageTime("2026-12-02T07:47:00Z", now)).toBe("14.47 WIB · 6 jam lalu");
    expect(packageTime("2026-12-02T14:05:40Z", now)).toBe("21.05 · baru saja");
  });
  it("kemarin: tanggal lengkap", () => {
    expect(packageTime("2026-12-01T08:16:00Z", now)).toContain("Desember 2026");
  });
});
