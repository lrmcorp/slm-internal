import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const { tabLabel } = await import("@/components/forms/MultiPenjualanForm");

describe("beberapa nota sekaligus", () => {
  it("judul tab memakai nama customer, atau Nota N bila masih Walk In/kosong", () => {
    expect(tabLabel({ number: 1, customerName: "" })).toBe("Nota 1");
    expect(tabLabel({ number: 2, customerName: "Walk In" })).toBe("Nota 2");
    expect(tabLabel({ number: 3, customerName: "  Budi " })).toBe("Budi");
  });
});
