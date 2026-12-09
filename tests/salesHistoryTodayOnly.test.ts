import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/sales/store", () => ({
  getSalesRecord: vi.fn(),
  listSalesRecordsPage: vi.fn(),
  saleMoment: (sale: { transactionAt?: string; createdAt?: string; saleDate: string }) => new Date(sale.transactionAt || sale.createdAt || `${sale.saleDate}T00:00:00+07:00`).getTime()
}));
const { adminHistoryWindowStart, isSaleInHistoryWindow, salesHistoryFiltersForUser, salesHistoryTodayOnly } = await import("@/lib/sales/access");

describe("Riwayat Admin: hari ini dan kemarin, hari berganti 17.30 WIB", () => {
  it("awal periode = 00.00 WIB hari kemarin", () => {
    expect(adminHistoryWindowStart(new Date("2026-12-09T05:00:00Z")).toISOString()).toBe("2026-12-07T17:00:00.000Z"); // 9 Des 12.00 -> 8 Des 00.00
    expect(adminHistoryWindowStart(new Date("2026-12-09T10:29:00Z")).toISOString()).toBe("2026-12-07T17:00:00.000Z"); // 17.29
    expect(adminHistoryWindowStart(new Date("2026-12-09T10:30:00Z")).toISOString()).toBe("2026-12-08T17:00:00.000Z"); // 17.30 -> 9 Des 00.00
    expect(adminHistoryWindowStart(new Date("2026-12-09T18:00:00Z")).toISOString()).toBe("2026-12-08T17:00:00.000Z"); // 10 Des 01.00
    expect(adminHistoryWindowStart(new Date("2026-12-01T05:00:00Z")).toISOString()).toBe("2026-11-29T17:00:00.000Z"); // lintas bulan
  });

  it("Admin: filter tanggal diganti batas 17.30; filter lain tetap. Owner tidak dibatasi", () => {
    expect(salesHistoryTodayOnly({ role: "ADMIN" })).toBe(true);
    expect(salesHistoryFiltersForUser({ role: "ADMIN" }, { from: "2026-11-01", keyword: "budi" }, new Date("2026-12-09T05:00:00Z")))
      .toEqual({ from: undefined, to: undefined, keyword: "budi", sinceAt: "2026-12-07T17:00:00.000Z" });
    expect(salesHistoryFiltersForUser({ role: "OWNER" }, { from: "2026-11-01" })).toEqual({ from: "2026-11-01" });
  });

  it("detail/ubah nota: Admin hanya periode berjalan", () => {
    const now = new Date("2026-12-09T11:00:00Z"); // 9 Des 18.00 WIB -> sejak 9 Des 00.00
    expect(isSaleInHistoryWindow({ role: "ADMIN" }, { saleDate: "2026-12-09", transactionAt: "2026-12-09T02:00:00Z" }, now)).toBe(true);
    expect(isSaleInHistoryWindow({ role: "ADMIN" }, { saleDate: "2026-12-08", transactionAt: "2026-12-08T09:00:00Z" }, now)).toBe(false);
    expect(isSaleInHistoryWindow({ role: "OWNER" }, { saleDate: "2026-12-01" }, now)).toBe(true);
  });
});
