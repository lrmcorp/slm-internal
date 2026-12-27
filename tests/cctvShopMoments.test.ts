import { beforeEach, describe, expect, it, vi } from "vitest";
import { salesAround, salesPerDay } from "@/lib/cctv/shopMoments";

vi.mock("server-only", () => ({}));
const user = vi.hoisted(() => ({ id: "u1", role: "OWNER" }));
const findMany = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/session", () => ({ getCurrentUser: vi.fn(async () => user) }));
vi.mock("@/lib/features", () => ({ cctvEnabledForRequest: vi.fn(async () => true) }));
vi.mock("@/lib/db/prisma", () => ({ prisma: { salesRecord: { findMany } } }));

const at = (time: string) => Date.parse(`2026-12-27T${time}:00+07:00`);

describe("foto toko dan nota", () => {
  beforeEach(() => {
    Object.assign(user, { id: "u1", role: "OWNER" });
    vi.resetModules();
    vi.stubEnv("CCTV_BASE_URL", "https://cctv.test");
    vi.stubEnv("SLM_API_TOKEN", "token");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: true })));
  });

  it("menghitung nota 10 menit sebelum sampai 20 menit sesudah foto", () => {
    const sales = ["09:49", "09:50", "10:20", "10:21"].map((time) => ({ at: at(time), total: 100, cash: 40 }));
    expect(salesAround("2026-12-27T10:00:00+07:00", sales, at("10:15"))).toEqual({ count: 2, total: 200, cash: 80, complete: false });
    expect(salesAround("2026-12-27T10:00:00+07:00", [], at("10:21"))).toMatchObject({ count: 0, complete: true });
  });

  it("mengelompokkan nota menurut tanggal WIB", () => {
    expect([...salesPerDay([{ at: Date.parse("2026-12-26T18:00:00Z"), total: 1, cash: 0 }, { at: at("23:59"), total: 1, cash: 0 }])]).toEqual([["2026-12-27", 2]]);
  });

  it("memisahkan bagian tunai dan memakai waktu nota", async () => {
    const base = { transactionAt: null, createdAt: new Date(at("10:00")), paymentSplits: null };
    findMany.mockResolvedValue([
      { ...base, total: 100, paymentMethod: "Cash" },
      { ...base, total: 100, paymentMethod: "Tempo", transactionAt: new Date(at("11:00")) },
      { ...base, total: 100, paymentMethod: "Split", paymentSplits: [{ method: "Cash", amount: 30 }, { method: "TF", amount: 70 }] },
    ]);
    const { salesForShopMoments } = await import("@/lib/cctv/shopSales");
    expect(await salesForShopMoments("2026-12-27", "2026-12-27")).toEqual([
      { at: at("10:00"), total: 100, cash: 100 }, { at: at("11:00"), total: 100, cash: 0 }, { at: at("10:00"), total: 100, cash: 30 },
    ]);
  });

  it("foto hanya bisa dibuka dan dihapus Owner", async () => {
    const { DELETE } = await import("@/app/api/cctv/moments/[id]/route");
    const { GET } = await import("@/app/api/cctv/moments/[id]/photo/route");
    const params = (id: string) => ({ params: Promise.resolve({ id }) });
    const request = new Request("http://localhost/x");
    expect((await DELETE(request, params("4"))).status).toBe(200);
    expect(fetch).toHaveBeenCalledWith("https://cctv.test/api/v1/slm/people/moments/4", expect.objectContaining({ method: "DELETE" }));
    expect((await DELETE(request, params("../staff/4"))).status).toBe(404);
    vi.mocked(fetch).mockClear();
    user.role = "SUPERVISOR";
    expect((await DELETE(request, params("4"))).status).toBe(403);
    expect((await GET(request, params("4"))).status).toBe(403);
    expect(fetch).not.toHaveBeenCalled();
  });
});
