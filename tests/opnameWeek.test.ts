import { describe, expect, it } from "vitest";
import { opnameWeekRange, summarizeOpnameDifferences } from "@/lib/inventory/opnameWeek";

describe("opnameWeekRange", () => {
  it("minggu berjalan Senin 00.00 sampai Senin berikutnya 00.00 WIB", () => {
    // Rabu 30 Des 2026 10.00 WIB.
    const { start, end } = opnameWeekRange(new Date("2026-12-30T10:00:00+07:00"));
    expect(start.toISOString()).toBe(new Date("2026-12-28T00:00:00+07:00").toISOString());
    expect(end.toISOString()).toBe(new Date("2027-01-04T00:00:00+07:00").toISOString());
  });

  it("Minggu malam masih minggu yang sama, Senin dini hari WIB sudah minggu baru", () => {
    const sunday = opnameWeekRange(new Date("2027-01-03T23:30:00+07:00"));
    const monday = opnameWeekRange(new Date("2027-01-04T00:10:00+07:00"));
    expect(sunday.start.toISOString()).toBe(new Date("2026-12-28T00:00:00+07:00").toISOString());
    expect(monday.start.toISOString()).toBe(new Date("2027-01-04T00:00:00+07:00").toISOString());
  });
});

describe("summarizeOpnameDifferences", () => {
  it("memisahkan rugi (kurang) dan lebih, nilai = selisih x modal", () => {
    const summary = summarizeOpnameDifferences([
      { differenceQty: -3, unitCost: 10000 },
      { differenceQty: 2, unitCost: 5000 },
      { differenceQty: -1.5, unitCost: 2000 },
      { differenceQty: -4, unitCost: 0 }
    ]);
    expect(summary).toEqual({ lossQty: 8.5, lossValue: 33000, gainQty: 2, gainValue: 10000, netValue: -23000 });
  });
});
