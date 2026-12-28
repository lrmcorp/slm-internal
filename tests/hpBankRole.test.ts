import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";
import { can, landingPageForRole } from "@/lib/auth/roles";
import { createSessionToken, LOCAL_SESSION_COOKIE } from "@/lib/auth/sessionToken";

const req = (path: string) => {
  const token = createSessionToken("hp-1", "HP_BANK", Date.now());
  return new NextRequest(`http://local${path}`, { headers: { cookie: `${LOCAL_SESSION_COOKIE}=${token}` } });
};

describe("akun HP Notifikasi Bank", () => {
  afterEach(() => vi.unstubAllEnvs());
  // Jam akses dibuka 24 jam supaya tes tidak bergantung jam berjalan.
  const asHpBank = () => {
    vi.stubEnv("ACCESS_HOURS_HP_BANK", "00:00-24:00");
    vi.stubEnv("AUTH_SESSION_SECRET", "rahasia-uji-panjang-sekali-1234567890");
  };

  it("tidak punya izin apa pun dan mendarat di /hp-bank", () => {
    expect(landingPageForRole("HP_BANK")).toBe("/hp-bank");
    expect(can({ role: "HP_BANK" }, "sales.view" as never)).toBe(false);
  });

  it.each(["/dashboard", "/penjualan", "/uang-masuk", "/reports"])("halaman %s dialihkan ke /hp-bank", (path) => {
    asHpBank();
    const res = proxy(req(path));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://local/hp-bank");
  });

  it.each(["/api/sales", "/api/dashboard/summary", "/api/bank-notifications/devices"])("API %s ditolak", (path) => {
    asHpBank();
    expect(proxy(req(path)).status).toBe(403);
  });

  it("boleh membuka /hp-bank dan API hubungkan HP", () => {
    asHpBank();
    expect(proxy(req("/hp-bank")).headers.get("location")).toBeNull();
    expect(proxy(req("/api/bank-notifications/self-link")).status).not.toBe(403);
  });
});

describe("sesi dan jam akun HP Notifikasi Bank", () => {
  // Senin 28 Des 2026 02.00 WIB dan Minggu 27 Des 2026 12.00 WIB.
  const mondayNight = Date.UTC(2026, 11, 27, 19, 0);
  const sunday = Date.UTC(2026, 11, 27, 5, 0);

  it("tanpa batas jam kecuali Minggu", async () => {
    const { withinAccessHours } = await import("@/lib/auth/sessionToken");
    expect(withinAccessHours("HP_BANK", mondayNight)).toBe(true);
    expect(withinAccessHours("HP_BANK", sunday)).toBe(false);
  });

  it("login diingat setahun", async () => {
    vi.stubEnv("AUTH_SESSION_SECRET", "rahasia-uji-panjang-sekali-1234567890");
    const { createSessionToken, readSessionToken } = await import("@/lib/auth/sessionToken");
    const now = Date.now();
    const exp = readSessionToken(createSessionToken("hp-1", "HP_BANK", now))!.exp;
    expect(exp - Math.floor(now / 1000)).toBeGreaterThan(360 * 86400);
  });

  it("hari Minggu sesi tidak dihapus proxy", () => {
    vi.useFakeTimers();
    vi.setSystemTime(sunday);
    vi.stubEnv("AUTH_SESSION_SECRET", "rahasia-uji-panjang-sekali-1234567890");
    const res = proxy(req("/hp-bank"));
    expect(res.cookies.get(LOCAL_SESSION_COOKIE)?.value ?? "kept").toBe("kept");
    vi.useRealTimers();
  });
});
