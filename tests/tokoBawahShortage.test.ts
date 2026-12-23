import { describe, expect, it } from "vitest";
import { compareShipmentWithNota, computeShortages, reduceLines } from "@/lib/tokoBawah/shortage";
import { nameSimilarity } from "@/lib/suratJalan/match";

describe("kekurangan stok untuk toko bawah", () => {
  const lines = [
    { productRef: "APL", name: "Apel", unit: "pcs", quantity: 1 },
    { productRef: "NAGA", name: "Buah naga", unit: "pcs", quantity: 3 },
    { productRef: "JRK", name: "Jeruk", unit: "pcs", quantity: 2 }
  ];

  it("draft: stok yang ada dipakai dulu, sisanya diminta", () => {
    const onHand = new Map([["APL", 0], ["NAGA", 1], ["JRK", 5]]);
    expect(computeShortages(lines, onHand, false)).toEqual([
      { productRef: "APL", name: "Apel", unit: "pcs", saleQty: 1, shortage: 1 },
      { productRef: "NAGA", name: "Buah naga", unit: "pcs", saleQty: 3, shortage: 2 }
    ]);
  });

  it("final: stok sudah dipotong, jumlah penjualan dikembalikan dulu", () => {
    // Setelah potong: apel -1, naga -2, jeruk 3 (stok awal 0, 1, 5).
    const onHand = new Map([["APL", -1], ["NAGA", -2], ["JRK", 3]]);
    expect(computeShortages(lines, onHand, true).map((s) => [s.productRef, s.shortage])).toEqual([["APL", 1], ["NAGA", 2]]);
  });

  it("invoice MJ: barang yang tidak ikut terpotong stoknya tetap diminta penuh", () => {
    // Hanya APL yang benar-benar terpotong (stok awal 0 → -1). NAGA dan JRK tidak ada di master, tidak terpotong.
    const onHand = new Map([["APL", -1]]);
    const deducted = new Map([["APL", 1]]);
    expect(computeShortages(lines, onHand, deducted).map((s) => [s.productRef, s.shortage])).toEqual([["APL", 1], ["NAGA", 3], ["JRK", 2]]);
  });

  it("barang yang sama di dua baris dijumlahkan; barang baru tanpa stok diminta penuh", () => {
    const result = computeShortages([...lines, { productRef: "naga", name: "Buah naga", unit: "pcs", quantity: 2 }, { productRef: "BARU", name: "Barang baru", unit: null, quantity: 4 }], new Map([["NAGA", 1]]), false);
    expect(result.find((s) => s.productRef === "NAGA")).toMatchObject({ saleQty: 5, shortage: 4 });
    expect(result.find((s) => s.productRef === "BARU")).toMatchObject({ shortage: 4 });
  });

  it("kurang kirim dikurangi dari baris terakhir dulu", () => {
    expect(reduceLines([{ id: "a", quantity: 2 }, { id: "b", quantity: 1 }], 2)).toEqual([
      { id: "b", oldQty: 1, newQty: 0 },
      { id: "a", oldQty: 2, newQty: 1 }
    ]);
  });
});

describe("nota tulisan dibanding isian sistem", () => {
  const shipment = [
    { productRef: "NAGA", name: "Buah naga", unit: "pcs", supplied: 2 },
    { productRef: "NAGA", name: "Buah naga", unit: "pcs", supplied: 1 },
    { productRef: "APL", name: "Apel", unit: "pcs", supplied: 0 }
  ];

  it("total per barang sama: cocok (barang kosong tidak perlu ada di nota)", () => {
    expect(compareShipmentWithNota(shipment, [{ name: "buah naga", quantity: 3 }], nameSimilarity)).toEqual({ match: true, problems: [] });
  });

  it("jumlah beda atau barang tambahan di nota: tidak cocok", () => {
    const result = compareShipmentWithNota(shipment, [{ name: "buah naga", quantity: 2 }, { name: "Jeruk", quantity: 1 }], nameSimilarity);
    expect(result.match).toBe(false);
    expect(result.problems).toEqual(["Buah naga: di sistem 3, di nota 2", "Jeruk: di nota 1, tidak ada di sistem"]);
  });
});
