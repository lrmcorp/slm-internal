import { describe, expect, it } from "vitest";
import { findBestSale, nameSimilarity, scoreSale, type CandidateSale } from "@/lib/suratJalan/match";

const sale = (id: string, saleDate: string, items: [string, string, number][]): CandidateSale => ({
  id, transactionNumber: id, customerName: "C", saleDate, items: items.map(([code, name, quantity]) => ({ code, name, quantity, unit: "Lusin" }))
});

describe("cocokkan surat jalan bawah ke penjualan", () => {
  it("nama mirip walau disingkat", () => {
    expect(nameSimilarity("Ubur2 Merah", "Ubur2 Merah Besar")).toBeGreaterThanOrEqual(0.5);
    expect(nameSimilarity("Gunting", "Sikat Gigi")).toBe(0);
  });

  it("memilih penjualan dengan barang dan jumlah sama", () => {
    const items = [{ name: "Ubur ubur besar", quantity: 2, unit: "lusin" }];
    const a = sale("A", "2026-12-18", [["UB-01", "Ubur Ubur Besar", 2]]);
    const b = sale("B", "2026-12-18", [["UB-01", "Ubur Ubur Besar", 5]]);
    const c = sale("C", "2026-12-18", [["SK-01", "Sikat", 2]]);
    const best = findBestSale(items, [b, c, a], "2026-12-18");
    expect(best?.saleId).toBe("A");
    expect(best!.score).toBeGreaterThanOrEqual(0.8);
  });

  it("jumlah beda = perlu dicek", () => {
    const items = [{ name: "Ubur ubur besar", quantity: 2, unit: null }];
    expect(scoreSale(items, sale("B", "2026-12-18", [["UB-01", "Ubur Ubur Besar", 5]]), "2026-12-18")).toBeLessThan(0.8);
  });

  it("penjualan yang sudah dipakai dilewati", () => {
    const items = [{ name: "Ubur ubur besar", quantity: 2, unit: null }];
    const a = sale("A", "2026-12-18", [["UB-01", "Ubur Ubur Besar", 2]]);
    expect(findBestSale(items, [a], "2026-12-18", new Set(["A"]))).toBeNull();
  });
});
