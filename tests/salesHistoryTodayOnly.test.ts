import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const tempoRows = [{ salesId: "S-open", status: "overdue", updatedAt: new Date("2026-11-01T00:00:00Z") }, { salesId: "S-lunas", status: "paid", updatedAt: new Date("2026-12-07T00:00:00Z") }, { salesId: "S-baru-lunas", status: "paid", updatedAt: new Date("2026-12-09T03:00:00Z") }, { salesId: "S-batal", status: "cancelled", updatedAt: new Date("2026-12-09T03:00:00Z") }];
vi.mock("@/lib/db/prisma", () => ({ prisma: { tempoReceivable: {
  findMany: async () => tempoRows,
  findUnique: async ({ where }: { where: { salesId: string } }) => tempoRows.find((row) => row.salesId === where.salesId) ?? null
} } }));
vi.mock("@/lib/sales/store", () => ({
  getSalesRecord: vi.fn(),
  listSalesRecordsPage: vi.fn(),
  saleMoment: (sale: { transactionAt?: string; createdAt?: string; saleDate: string }) => new Date(sale.transactionAt || sale.createdAt || `${sale.saleDate}T00:00:00+07:00`).getTime()
}));
const { adminHistoryWindowStart, canOpenSaleInHistory, isSaleInHistoryWindow, salesHistoryFiltersForUser, salesHistoryFiltersWithTempo, salesHistoryTodayOnly } = await import("@/lib/sales/access");

describe("Riwayat Admin: nominal hanya hari ini, hari berganti 17.30 WIB", () => {
  it("awal periode = 00.00 WIB hari ini (setelah 17.30 = besok)", () => {
    expect(adminHistoryWindowStart(new Date("2026-12-09T05:00:00Z")).toISOString()).toBe("2026-12-08T17:00:00.000Z"); // 9 Des 12.00 -> 9 Des 00.00
    expect(adminHistoryWindowStart(new Date("2026-12-09T10:29:00Z")).toISOString()).toBe("2026-12-08T17:00:00.000Z"); // 17.29
    expect(adminHistoryWindowStart(new Date("2026-12-09T10:30:00Z")).toISOString()).toBe("2026-12-09T17:00:00.000Z"); // 17.30 -> 10 Des 00.00
    expect(adminHistoryWindowStart(new Date("2026-12-09T18:00:00Z")).toISOString()).toBe("2026-12-09T17:00:00.000Z"); // 10 Des 01.00
    expect(adminHistoryWindowStart(new Date("2026-12-01T05:00:00Z")).toISOString()).toBe("2026-11-30T17:00:00.000Z"); // lintas bulan
  });

  it("Admin: filter tanggal diganti batas 17.30; filter lain tetap. Owner tidak dibatasi", () => {
    expect(salesHistoryTodayOnly({ role: "ADMIN" })).toBe(true);
    expect(salesHistoryFiltersForUser({ role: "ADMIN" }, { from: "2026-11-01", keyword: "budi" }, new Date("2026-12-09T05:00:00Z")))
      .toEqual({ from: undefined, to: undefined, keyword: "budi", sinceAt: "2026-12-08T17:00:00.000Z" });
    expect(salesHistoryFiltersForUser({ role: "OWNER" }, { from: "2026-11-01" })).toEqual({ from: "2026-11-01" });
  });

  it("detail/ubah nota: Admin hanya periode berjalan", () => {
    const now = new Date("2026-12-09T11:00:00Z"); // 9 Des 18.00 WIB -> sejak 10 Des 00.00 (hari berganti 17.30)
    expect(isSaleInHistoryWindow({ role: "ADMIN" }, { saleDate: "2026-12-09", transactionAt: "2026-12-09T10:45:00Z" }, now)).toBe(false);
    expect(isSaleInHistoryWindow({ role: "ADMIN" }, { saleDate: "2026-12-10", transactionAt: "2026-12-09T17:30:00Z" }, now)).toBe(true);
    expect(isSaleInHistoryWindow({ role: "ADMIN" }, { saleDate: "2026-12-08", transactionAt: "2026-12-08T09:00:00Z" }, now)).toBe(false);
    expect(isSaleInHistoryWindow({ role: "OWNER" }, { saleDate: "2026-12-01" }, now)).toBe(true);
  });
});

describe("Tempo di Riwayat Admin", () => {
  const now = new Date("2026-12-09T05:00:00Z");
  it("Tempo belum lunas tetap tampil walau lewat H-1; yang lunas/batal disembunyikan", async () => {
    const filters = await salesHistoryFiltersWithTempo({ role: "ADMIN" }, {}, now);
    expect(filters.alsoIncludeIds).toEqual(["S-open", "S-baru-lunas"]);
    expect(filters.excludeIds).toEqual(["S-lunas", "S-batal"]);
    expect(await salesHistoryFiltersWithTempo({ role: "OWNER" }, { from: "2026-01-01" }, now)).toEqual({ from: "2026-01-01" });
  });
  it("detail nota: Tempo belum lunas boleh walau lama; Tempo lunas tidak; nota biasa ikut H-1", async () => {
    expect(await canOpenSaleInHistory({ role: "ADMIN" }, { id: "S-open", saleDate: "2026-10-01" }, now)).toBe(true);
    expect(await canOpenSaleInHistory({ role: "ADMIN" }, { id: "S-lunas", saleDate: "2026-12-09", transactionAt: "2026-12-09T03:00:00Z" }, now)).toBe(false);
    expect(await canOpenSaleInHistory({ role: "ADMIN" }, { id: "S-cash", saleDate: "2026-10-01" }, now)).toBe(false);
    // Lunas 2 jam lalu (nota lama): masih tampil 1 hari sejak dilunasi.
    expect(await canOpenSaleInHistory({ role: "ADMIN" }, { id: "S-baru-lunas", saleDate: "2026-09-01" }, now)).toBe(true);
    expect(await canOpenSaleInHistory({ role: "ADMIN" }, { id: "S-baru-lunas", saleDate: "2026-09-01" }, new Date("2026-12-10T04:00:00Z"))).toBe(false);
    expect(await canOpenSaleInHistory({ role: "OWNER" }, { id: "S-lunas", saleDate: "2026-10-01" }, now)).toBe(true);
  });
});

describe("Tempo terlihat semua Admin walau nota dibuat user lain", () => {
  it("scope Admin: pembuat sendiri, MJ, atau nota Tempo yang masih ditampilkan", async () => {
    const actual = await vi.importActual<typeof import("@/lib/sales/store")>("@/lib/sales/store");
    const where = actual.buildSalesWhere({}, { createdByUserId: "admin-1", includeSources: ["MJ"], includeIds: ["S-ibrahim"] });
    expect(JSON.stringify(where.AND)).toContain('"createdByUserId":"admin-1"');
    expect(JSON.stringify(where.AND)).toContain('"source":{"in":["MJ"]}');
    expect(JSON.stringify(where.AND)).toContain('"id":{"in":["S-ibrahim"]}');
  });
});

describe("Riwayat Admin: nota lama tampil tanpa nominal", () => {
  it("nota lama dimasker; nota H-1 dan Tempo yang masih tampil tidak; Owner tidak pernah dimasker", async () => {
    const { adminHistoryView } = await import("@/lib/sales/access");
    // Hari berganti pukul 17.30 WIB, jadi waktu dikunci supaya hasilnya tidak tergantung jam tes dijalankan.
    vi.useFakeTimers({ now: new Date("2026-12-11T05:00:00Z"), toFake: ["Date"] });
    const admin = await adminHistoryView({ role: "ADMIN" }, { keyword: "x" });
    expect(admin.filters.alsoIncludeIds).toContain("S-open");
    expect(admin.isMasked({ id: "S-lama", saleDate: "2026-01-01", transactionAt: "2026-01-01T03:00:00Z" })).toBe(true);
    expect(admin.isMasked({ id: "S-open", saleDate: "2026-01-01" })).toBe(false);
    expect(admin.isMasked({ id: "S-hari-ini", saleDate: "2026-12-11", transactionAt: new Date().toISOString() })).toBe(false);
    const owner = await adminHistoryView({ role: "OWNER" }, {});
    expect(owner.isMasked({ id: "S-lama", saleDate: "2026-01-01" })).toBe(false);
    vi.useRealTimers();
  });
});

describe("Draft tidak ikut batas periode Admin", () => {
  it("draft lama tetap bisa dibuka Admin", async () => {
    const old = { id: "D-lama", transactionAt: "2026-11-01T03:00:00Z", saleDate: "2026-11-01", createdAt: "2026-11-01T03:00:00Z", approvalStatus: "draft" as const };
    expect(await canOpenSaleInHistory({ role: "ADMIN" }, old as never, new Date("2026-12-14T05:00:00Z"))).toBe(true);
  });
});
