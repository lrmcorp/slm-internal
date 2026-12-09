import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/sales/store", () => ({ getSalesRecord: vi.fn(), listSalesRecordsPage: vi.fn() }));
const { salesHistoryFiltersForUser, salesHistoryTodayOnly } = await import("@/lib/sales/access");

describe("Riwayat Penjualan Admin hanya hari ini", () => {
  const now = new Date("2026-12-09T20:30:00Z"); // 10 Des 03.30 WIB
  it("Admin: tanggal dikunci ke hari ini WIB, filter lain tetap", () => {
    expect(salesHistoryTodayOnly({ role: "ADMIN" })).toBe(true);
    expect(salesHistoryFiltersForUser({ role: "ADMIN" }, { from: "2026-11-01", to: "2026-11-30", keyword: "budi" }, now))
      .toEqual({ from: "2026-12-10", to: "2026-12-10", keyword: "budi" });
  });
  it("Owner dan role lain tidak dibatasi", () => {
    expect(salesHistoryFiltersForUser({ role: "OWNER" }, { from: "2026-11-01" }, now)).toEqual({ from: "2026-11-01" });
    expect(salesHistoryTodayOnly({ role: "SUPERVISOR" })).toBe(false);
  });
});

describe("detail/ubah nota Admin hanya hari ini", async () => {
  const { isSaleInHistoryWindow } = await import("@/lib/sales/access");
  const now = new Date("2026-12-09T05:00:00Z"); // 9 Des 12.00 WIB
  it("Admin: nota hari ini boleh, kemarin tidak; Owner selalu boleh", () => {
    expect(isSaleInHistoryWindow({ role: "ADMIN" }, { saleDate: "2026-12-09", transactionAt: "2026-12-09T01:00:00Z" }, now)).toBe(true);
    expect(isSaleInHistoryWindow({ role: "ADMIN" }, { saleDate: "2026-12-08", transactionAt: "2026-12-08T10:00:00Z" }, now)).toBe(false);
    expect(isSaleInHistoryWindow({ role: "OWNER" }, { saleDate: "2026-12-08" }, now)).toBe(true);
  });
});
