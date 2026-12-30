import { describe, expect, it } from "vitest";
import { orderStateForSale } from "@/lib/tokoBawah/orderState";

const now = new Date("2026-12-30T03:00:00Z");
const item = (productRef: string, quantity: number, fromTokoBawah?: boolean) => ({ productRef, quantity, fromTokoBawah }) as never;
const sale = (items: never[], extra = {}) => ({ items, approvalStatus: "approved", createdAt: "2026-12-29T07:34:00Z", ...extra }) as never;

describe("orderStateForSale", () => {
  it("menandai semua barang stok 0 yang belum dipilih, bukan yang stoknya hanya kurang", () => {
    expect(orderStateForSale(sale([item("DntR28-1C", 3), item("Ubur36Glp", 3), item("KK-01", 5)]), { "dntr28-1c": 3, ubur36glp: 3, "kk-01": 2 }, [], now))
      .toEqual({ "dntr28-1c": "belum", ubur36glp: "belum" });
  });
  it("mengikuti status pesanan; yang dibatalkan Admin atau diabaikan Owner tidak ditandai lagi", () => {
    const items = [item("A", 1, true), item("B", 1, true), item("C", 1, true), item("D", 1), item("E", 1)];
    const requests = [["A", "menunggu"], ["B", "dikirim"], ["C", "batal"], ["D", "diabaikan"], ["E", "batal"]].map(([productRef, status]) => ({ productRef, status }));
    expect(orderStateForSale(sale(items), { a: 1, b: 1, c: 1, d: 1, e: 1 }, requests, now)).toEqual({ a: "menunggu", b: "dikirim", e: "belum" });
  });
  it("tidak menandai invoice MJ, PO, nota batal, dan nota lama", () => {
    for (const extra of [{ source: "MJ" }, { isPreOrder: true }, { approvalStatus: "cancelled" }, { createdAt: "2026-12-20T00:00:00Z" }]) {
      expect(orderStateForSale(sale([item("A", 1)], extra), { a: 1 }, [], now)).toEqual({});
    }
  });
});
