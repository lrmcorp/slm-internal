import { describe, expect, it } from "vitest";
import { preOrderMinimumDp, preOrderProblem } from "@/lib/sales/preOrder";

describe("PO dengan DP", () => {
  const base = { isPreOrder: true, paymentMethod: "Tempo", initialPaymentAmount: 500_000, dpProofUrl: "/uploads/dp.jpg" };
  it("DP minimal 50% (dibulatkan ke atas)", () => {
    expect(preOrderMinimumDp(1_000_001)).toBe(500_001);
    expect(preOrderProblem(base, 1_000_000)).toBeNull();
    expect(preOrderProblem({ ...base, initialPaymentAmount: 499_999 }, 1_000_000)).toContain("minimal 50%");
  });
  it("bukti bayar wajib, DP tidak boleh sama dengan total, harus lewat alur Tempo", () => {
    expect(preOrderProblem({ ...base, dpProofUrl: "" }, 1_000_000)).toContain("bukti bayar");
    expect(preOrderProblem({ ...base, initialPaymentAmount: 1_000_000 }, 1_000_000)).toContain("Cash atau TF");
    expect(preOrderProblem({ ...base, paymentMethod: "Cash" }, 1_000_000)).toContain("PO harus");
  });
  it("draft boleh belum lengkap; bukan PO tidak diperiksa", () => {
    expect(preOrderProblem({ ...base, initialPaymentAmount: 0, dpProofUrl: "", isDraft: true }, 1_000_000)).toBeNull();
    expect(preOrderProblem({ isPreOrder: false, paymentMethod: "Tempo", initialPaymentAmount: 0 }, 1_000_000)).toBeNull();
  });
});
