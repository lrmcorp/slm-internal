import { describe, expect, it } from "vitest";
import { groupPreOrdersByProduct } from "@/lib/sales/preOrderByProduct";
import type { PreOrderRow } from "@/lib/sales/preOrderList";

const po = (id: string, customerName: string, items: { code: string; quantity: number; subtotal: number; unit?: string }[], source?: "MJ") => ({
  id, customerName, source,
  summary: { transactionNumber: id, isPreOrder: true, createdAt: "", items: items.map((i) => ({ name: `Barang ${i.code}`, unit: i.unit ?? "Lusin", unitPrice: 0, ...i })) }
}) as unknown as PreOrderRow;

describe("rekap PO per barang", () => {
  it("menjumlah nominal, karton, dan customer per kode", () => {
    const groups = groupPreOrdersByProduct(
      [po("1", "Budi", [{ code: "A1", quantity: 60, subtotal: 600 }, { code: "B2", quantity: 5, subtotal: 50 }]), po("2", "Sari", [{ code: "a1", quantity: 30, subtotal: 300 }], "MJ"), po("3", "Budi", [{ code: "A1", quantity: 30, subtotal: 300 }])],
      new Map([["A1", { unit: "Lusin", unitsPerKoli: 60 }]])
    );
    expect(groups[0]).toMatchObject({ code: "A1", quantity: 120, koli: 2, nominal: 1200, poCount: 3 });
    expect(groups[0].customers).toEqual([{ name: "Budi", quantity: 90 }, { name: "Sari", quantity: 30, source: "MJ" }]);
    expect(groups[1]).toMatchObject({ code: "B2", koli: null, nominal: 50 });
  });

  it("karton kosong bila satuan PO beda dengan Master Barang", () => {
    const [group] = groupPreOrdersByProduct([po("1", "Budi", [{ code: "A1", quantity: 12, subtotal: 100, unit: "Pcs" }])], new Map([["A1", { unit: "Lusin", unitsPerKoli: 60 }]]));
    expect(group.koli).toBeNull();
  });
});
