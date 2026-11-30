import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const createExpense = vi.fn(async (input: unknown) => ({ success: true, data: input }));
vi.mock("@/lib/api/expenses", () => ({ createExpense }));
vi.mock("@/lib/auth/session", () => ({ getCurrentUser: async () => ({ id: "u1", name: "Rina", role: "ADMIN" }) }));
vi.mock("@/lib/db/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/business/masterData", () => ({
  CASH_WALK_IN_REKENING_ID: "cash-w",
  listBookkeepingTypes: async () => [
    { id: "AJ", code: "AJ", name: "Aneka Jaya", isActive: true, sortOrder: 1 },
    { id: "W", code: "W", name: "Walk In", isActive: true, sortOrder: 2 }
  ],
  rekeningForTipe: async () => [{ id: "bca", name: "BCA" }, { id: "cash-w", name: "Kas Walk In", isCash: true }]
}));
const { createQuickExpense } = await import("@/lib/expenses/quickExpense");
const { ROLE_PERMISSIONS } = await import("@/lib/auth/roles");

describe("uang kecil sales", () => {
  beforeEach(() => createExpense.mockClear());

  it("cukup keperluan dan nominal; sistem mengisi kas Walk In, beban operasional, dan nama sales", async () => {
    await createQuickExpense({ purpose: "Ongkos kirim", amount: 5000 });
    expect(createExpense).toHaveBeenCalledWith(expect.objectContaining({
      tipeId: "W", rekeningId: "cash-w", coaId: "6-1001", categoryCode: "operational_expense",
      vendorName: "Rina", description: "Uang kecil: Ongkos kirim", amount: 5000, paymentMethod: "Cash"
    }));
    // Tidak memaksa status disetujui: alur persetujuan pengeluaran tetap berlaku untuk sales.
    expect(createExpense.mock.calls[0][0]).not.toHaveProperty("approvalStatus");
  });

  it("menolak keperluan di luar daftar, nominal kosong, dan nominal terlalu besar", async () => {
    await expect(createQuickExpense({ purpose: "Liburan", amount: 5000 })).rejects.toThrow(/keperluan/);
    await expect(createQuickExpense({ purpose: "Parkir", amount: 0 })).rejects.toThrow(/nominal/);
    await expect(createQuickExpense({ purpose: "Parkir", amount: 50_000_000 })).rejects.toThrow(/maksimal/);
    expect(createExpense).not.toHaveBeenCalled();
  });

  it("sales (Admin) punya akses uang kecil tetapi tetap tanpa Input Pengeluaran lengkap", () => {
    expect(ROLE_PERMISSIONS.ADMIN).toContain("pengeluaran.quick");
    expect(ROLE_PERMISSIONS.ADMIN).not.toContain("pengeluaran.create");
  });
});
