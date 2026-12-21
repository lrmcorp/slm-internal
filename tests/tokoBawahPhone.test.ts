import { describe, expect, it } from "vitest";
import { normalizeWaNumber } from "@/lib/tokoBawah/phone";

describe("nomor WA toko bawah", () => {
  it("menerima +62, 62, 0, dan 8 dengan spasi, strip, atau karakter tak terlihat dari WhatsApp", () => {
    for (const input of ["+6285894331509", "\u202a+62 858-9433-1509\u202c", "085894331509", "85894331509", "6285894331509"]) {
      expect(normalizeWaNumber(input)).toBe("6285894331509");
    }
  });
  it("menolak yang bukan nomor HP", () => {
    expect(normalizeWaNumber("12345")).toBeNull();
    expect(normalizeWaNumber("abc")).toBeNull();
  });
});
