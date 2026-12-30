import { describe, expect, it } from "vitest";
import { parseBankNotification, parseRupiah } from "@/lib/bankNotifications/parse";
import { expectedTransferAmount, matchCandidates, type SaleForMatch } from "@/lib/bankNotifications/match";

describe("parseRupiah", () => {
  it.each([
    ["1.250.000", 1250000],
    ["1.250.000,00", 1250000],
    ["1,250,000.00", 1250000],
    ["50000", 50000],
    ["150.000,50", 150000.5],
  ])("%s", (raw, expected) => expect(parseRupiah(raw)).toBe(expected));
});

describe("parseBankNotification", () => {
  it("kalimat BCA mobile (Financial Diary) terbaca sebagai uang masuk", () => {
    const p = parseBankNotification("BCA mobile", "Financial Diary: Pemasukan sebesar IDR 1,250,000.00 dari **DI SANT***SO di kategori Transfer Rekening.");
    expect([p.direction, p.amount, p.sensitive]).toEqual(["masuk", 1250000, false]);
    expect(parseBankNotification("BCA mobile", "Financial Diary: Pengeluaran sebesar IDR 50,000.00 di kategori Transfer Rekening.").direction).not.toBe("masuk");
  });
  it("uang masuk dengan pengirim", () => {
    const p = parseBankNotification("Pemasukan", "Pemasukan sebesar Rp 1.250.000,00 dari BUDI SANTOSO ke rekening Anda.");
    expect(p).toMatchObject({ sensitive: false, amount: 1250000, direction: "masuk", senderName: "BUDI SANTOSO" });
  });
  it("tanpa kata pemasukan tidak dihitung masuk", () => {
    expect(parseBankNotification("Dana Masuk", "Dana masuk Rp 50.000 dari BUDI").direction).not.toBe("masuk");
  });
  it("QRIS dengan kata pemasukan dihitung masuk", () => {
    expect(parseBankNotification("Pemasukan", "Pemasukan QRIS IDR 75.000").direction).toBe("masuk");
  });
  it("uang keluar", () => {
    expect(parseBankNotification("Transaksi", "Dana keluar Rp 100.000 ke TOKO X").direction).toBe("keluar");
  });
  it("OTP ditandai rahasia", () => {
    expect(parseBankNotification("myBCA", "Kode OTP 123456. Jangan berikan kode ini kepada siapa pun.").sensitive).toBe(true);
  });
  it("tanpa nominal", () => {
    expect(parseBankNotification("myBCA", "Selamat datang").amount).toBeNull();
  });
});

const sale = (id: string, minutesFromNoon: number, extra: Partial<SaleForMatch> = {}): SaleForMatch => ({
  id, paymentMethod: "TF", total: 250000, initialPaymentAmount: 0, initialPaymentMethod: null, paymentSplits: null,
  at: new Date(Date.UTC(2026, 11, 28, 5, 0) + minutesFromNoon * 60_000), ...extra,
});
const noon = new Date(Date.UTC(2026, 11, 28, 5, 0));

describe("pencocokan", () => {
  it("satu nota TF bernominal sama", () => {
    expect(matchCandidates(250000, noon, [sale("a", -30), sale("b", 10, { paymentMethod: "Cash" })])).toEqual(["a"]);
  });
  it("dua nota bernominal sama = dua kandidat, terdekat duluan", () => {
    expect(matchCandidates(250000, noon, [sale("a", -300), sale("b", -20)])).toEqual(["b", "a"]);
  });
  it("di luar jendela waktu tidak dihitung", () => {
    expect(matchCandidates(250000, noon, [sale("a", -13 * 60), sale("b", 3 * 60)])).toEqual([]);
  });
  it("Split hanya bagian TF", () => {
    expect(expectedTransferAmount(sale("s", 0, { paymentMethod: "Split", total: 300000, paymentSplits: [{ method: "Cash", amount: 100000 }, { method: "TF", amount: 200000 }] }))).toBe(200000);
  });
  it("DP transfer pada Tempo/PO", () => {
    expect(expectedTransferAmount(sale("t", 0, { paymentMethod: "Tempo", total: 900000, initialPaymentAmount: 300000, initialPaymentMethod: "TF" }))).toBe(300000);
  });
});

