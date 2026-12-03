import { describe, expect, it } from "vitest";
import { buildPaymentBreakdown } from "@/lib/dashboard/summary";
import type { Sale } from "@/lib/types/sales";

const sale = (over: Partial<Sale>): Sale => ({ id: Math.random().toString(36), saleDate: "2026-12-03", approvalStatus: "approved", paymentMethod: "Cash", total: 100_000, items: [], ...over } as Sale);

describe("metode pembayaran dashboard: Tempo", () => {
  it("Tempo tampil terpisah (sisa setelah DP) dan tidak menambah uang masuk", () => {
    const result = buildPaymentBreakdown([
      sale({ paymentMethod: "Cash", total: 50_000 }),
      sale({ paymentMethod: "Tempo", total: 300_000, initialPaymentAmount: 100_000 }),
      sale({ paymentMethod: "Tempo", total: 200_000 }),
      sale({ paymentMethod: "Tempo", total: 999_000, approvalStatus: "draft" })
    ]);
    expect(result.tempo).toEqual({ value: 400_000, count: 2 });
    expect(result.cash.value).toBe(50_000);
    expect(result.total).toBe(50_000);
  });
});
