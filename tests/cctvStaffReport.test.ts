import { beforeEach, describe, expect, it, vi } from "vitest";
import { dailyReportText, durationText, reportRange, setupNotes, watchingText, type PeopleReport } from "@/lib/cctv/peopleFormat";
import { activeNavSection, visibleNavSections } from "@/components/layout/navigation";

vi.mock("server-only", () => ({}));
const user = vi.hoisted(() => ({ id: "u1", role: "OWNER" }));
const push = vi.hoisted(() => ({ sent: [] as any[] }));
vi.mock("@/lib/auth/session", () => ({ getCurrentUser: vi.fn(async () => user) }));
vi.mock("@/lib/features", () => ({ cctvEnabledForRequest: vi.fn(async () => true) }));
vi.mock("@/lib/push/send", () => ({ sendPushToRoles: vi.fn(async (roles: any, payload: any) => { push.sent.push({ roles, payload }); }) }));
const people = vi.hoisted(() => ({ employees: vi.fn(), users: vi.fn() }));
const nota = vi.hoisted(() => ({ rows: [] as any[] }));
vi.mock("@/lib/db/prisma", () => ({ prisma: { employee: { findMany: people.employees }, user: { findMany: people.users }, salesRecord: { findMany: vi.fn(async () => nota.rows) }, auditLog: { create: vi.fn() }, cctvDetectionLog: { create: vi.fn() } } }));

const camera = { id: 1, name: "Camera 14", location: null, watched: true, storefront_zone: true, packing_area: true, path_ready: true, guard_ready: true };
const report = (over: Partial<PeopleReport> = {}): PeopleReport => ({
  from: "2026-12-25", to: "2026-12-25", days: [], has_events: true, candidates: 0, storefront_total: 34,
  admins: [{ id: 1, name: "Nia", served: 12, unverified: 0, average_seconds: 40 }, { id: 2, name: "Aida", served: 9, unverified: 1, average_seconds: 60 }],
  packing: [{ id: 3, name: "Budi", seen_seconds: 7200, idle_seconds: 3000 }], packing_unnamed: { seen_seconds: 3600, idle_seconds: 1800 },
  system: { last_seen_at: new Date().toISOString(), faces_ready: true, cameras: [camera] }, ...over,
});

async function call(method: "PUT" | "DELETE", body?: unknown, id = "7") {
  const route = await import("@/app/api/cctv/staff/[id]/route");
  return route[method](new Request("http://localhost/x", { method, body: body ? JSON.stringify(body) : undefined }), { params: Promise.resolve({ id }) });
}

describe("laporan staf CCTV", () => {
  beforeEach(() => {
    Object.assign(user, { id: "u1", role: "OWNER" });
    push.sent.length = 0;
    vi.resetModules();
    for (const [key, value] of Object.entries({ CCTV_BASE_URL: "https://cctv.test", SLM_API_TOKEN: "token", VAPID_PUBLIC_KEY: "a", VAPID_PRIVATE_KEY: "b" })) vi.stubEnv(key, value);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ merged: false })));
  });

  it("merapikan rentang tanggal dan lama waktu", () => {
    expect(reportRange(undefined, undefined, "2026-12-25")).toEqual({ from: "2026-12-25", to: "2026-12-25" });
    expect(reportRange("2026-12-30", "2026-12-25", "2026-12-25")).toEqual({ from: "2026-12-25", to: "2026-12-25" });
    expect(reportRange("2020-01-01", "2026-12-25", "2026-12-25").from).toBe("2026-09-24");
    expect(reportRange("2026-02-31", "x&y", "2026-12-25")).toEqual({ from: "2026-12-25", to: "2026-12-25" });
    expect([45, 180, 3600, 4800].map(durationText)).toEqual(["45 detik", "3 menit", "1 jam", "1 jam 20 menit"]);
  });

  it("menjelaskan kenapa angka kosong", () => {
    expect(setupNotes(report())).toEqual([]);
    expect(setupNotes(report({ system: { last_seen_at: null, faces_ready: false, cameras: [{ ...camera, storefront_zone: false, path_ready: false }] } }))).toHaveLength(3);
  });

  it("nama staf hanya bisa diubah Owner dan divalidasi", async () => {
    expect((await call("PUT", { name: " Nia ", role: "admin" })).status).toBe(200);
    expect(fetch).toHaveBeenCalledWith("https://cctv.test/api/v1/slm/people/staff/7", expect.objectContaining({ method: "PUT", body: '{"name":"Nia","role":"admin"}' }));
    expect((await call("PUT", { name: "", role: "admin" })).status).toBe(400);
    expect((await call("PUT", { name: "Nia", role: "toString" })).status).toBe(400);
    expect((await call("DELETE", undefined, "../report")).status).toBe(404);
    vi.mocked(fetch).mockClear();
    const { GET } = await import("@/app/api/cctv/staff/[id]/photo/route");
    for (const [role, status] of [["SUPERVISOR", 403], ["ADMIN", 403]] as const) {
      user.role = role;
      expect((await call("PUT", { name: "Nia", role: "admin" })).status).toBe(status);
      expect((await call("DELETE")).status).toBe(status);
      expect((await GET(new Request("http://localhost/x"), { params: Promise.resolve({ id: "7" }) })).status).toBe(status);
    }
    user.id = "unauthenticated";
    expect((await call("DELETE")).status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("pilihan karyawan dari data MKR tanpa nama ganda, dan tetap jalan kalau gagal dibaca", async () => {
    const { listStaffNames } = await import("@/lib/cctv/staffNames");
    people.employees.mockResolvedValueOnce([{ name: "Nia" }, { name: " Budi  Santoso " }]);
    people.users.mockResolvedValueOnce([{ name: "nia" }, { name: "Aida" }, { name: "" }]);
    expect(await listStaffNames()).toEqual(["Aida", "Budi Santoso", "Nia"]);
    expect(people.users.mock.calls[0][0].where).toEqual({ isActive: true, role: { notIn: ["OWNER", "HP_BANK"] } });
    people.employees.mockRejectedValueOnce(new Error("db"));
    people.users.mockResolvedValueOnce([]);
    expect(await listStaffNames()).toEqual([]);
  });

  it("foto karyawan hanya bisa didaftarkan Owner dan divalidasi", async () => {
    const { POST } = await import("@/app/api/cctv/staff/route");
    const post = (fields: Record<string, string | Blob>) => {
      const body = new FormData();
      for (const [key, value] of Object.entries(fields)) body.set(key, value as string);
      return POST(new Request("http://localhost/api/cctv/staff", { method: "POST", body }));
    };
    const photo = new Blob(["x"], { type: "image/jpeg" });
    expect((await post({ name: " Nia ", role: "admin", photo })).status).toBe(201);
    const [url, init] = vi.mocked(fetch).mock.calls[0] as [string, RequestInit];
    expect([url, (init.body as FormData).get("name")]).toEqual(["https://cctv.test/api/v1/slm/people/staff", "Nia"]);
    for (const bad of [{ name: "", role: "admin", photo }, { name: "Nia", role: "bos", photo }, { name: "Nia", role: "admin" }]) expect((await post(bad as Record<string, string>)).status).toBe(400);
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 405 }));
    expect((await post({ name: "Nia", role: "admin", photo })).status).toBe(502);
    user.role = "ADMIN";
    expect((await post({ name: "Nia", role: "admin", photo })).status).toBe(403);
  });

  it("menjelaskan keadaan AI saat belum ada wajah", () => {
    const system = report().system;
    expect(watchingText(report())).toBe("AI membaca 1 kamera. Belum ada wajah yang terlihat lebih dari 2 jam.");
    expect(watchingText(report({ system: { ...system, watching: { faces: 3, longest_minutes: 75 } } }))).toBe("AI membaca 1 kamera. 3 wajah sedang dipantau, yang terlama sudah 1 jam 15 menit dari 2 jam.");
    expect(watchingText(report({ system: { ...system, last_seen_at: null } }))).toContain("tidak aktif");
  });

  it("menu hanya untuk Owner dan tab yang aktif tidak tertukar", () => {
    const has = (role: any) => visibleNavSections(role).some((g) => g.sections.some((s) => s.links.some((l) => l.href === "/reports/cctv/staf")));
    expect([has("OWNER"), has("SUPERVISOR"), has("ADMIN"), has("FINANCE")]).toEqual([true, false, false, false]);
    const sections = visibleNavSections("OWNER").flatMap((g) => g.sections);
    expect(activeNavSection("/reports/cctv/staf", sections).href).toBe("/reports/cctv/staf");
    expect(activeNavSection("/reports/cctv", sections).href).toBe("/reports/cctv");
  });

  it("laporan harian dan wajah baru dikirim ke Owner saja", async () => {
    const { POST } = await import("@/app/api/cctv/events/route");
    const post = (body: unknown, token = "token") => POST(new Request("http://localhost/api/cctv/events", { method: "POST", headers: { "X-CCTV-Token": token }, body: JSON.stringify(body) }));
    expect((await post({ event_id: "d1", event_type: "people_daily_report", title: "Laporan CCTV hari ini", data: report() })).status).toBe(200);
    expect((await post({ event_id: "s1", event_type: "staff_candidate", title: "Wajah baru perlu diberi nama", message: "Beri nama" })).status).toBe(200);
    expect(push.sent.map((p) => p.roles)).toEqual([["OWNER"], ["OWNER"]]);
    expect(push.sent[0].payload).toMatchObject({ url: "/reports/cctv/staf", tag: "cctv-d1", body: dailyReportText(report(), { notes: 0, products: [] }) });
    expect((await post({ event_type: "people_daily_report" })).status).toBe(400);
    expect((await post({ event_type: "staff_candidate" }, "salah")).status).toBe(401);
  });

  it("isi laporan jam 11 dan 15: customer per admin, barang di nota, dan kecepatan packing", async () => {
    const item = (productRef: string, quantity: number) => ({ productRef, quantity, unitSnapshot: "Pcs" });
    nota.rows = [{ items: [item("A1 Tas Ransel", 2), item("A1 Tas Ransel", 1)] }, { items: [item("A1 Tas Ransel", 1), item("B2 Dompet", 9)] }];
    const { salesDigest } = await import("@/lib/cctv/shopSales");
    const digest = await salesDigest("2026-12-25", "2026-12-25");
    expect(digest).toEqual({ notes: 2, products: [{ name: "Tas Ransel", unit: "Pcs", notes: 2, quantity: 4 }, { name: "Dompet", unit: "Pcs", notes: 1, quantity: 9 }] });
    const full = report({ served_total: 21, packages_total: 7, packages_unassigned: 2, packing: [{ id: 3, name: "Budi", seen_seconds: 7200, idle_seconds: 3000, packages: 5, seconds_per_package: 720 }] });
    expect(dailyReportText(full, digest).split("\n")).toEqual([
      "Customer dilayani: 21 (Nia 12, Aida 9).",
      "34 orang melihat toko lebih dari 5 detik.",
      "Nota: 2. Barang tersering: Tas Ransel, Dompet.",
      "Paket: 7. Budi 5 (sekitar 12 menit per paket).",
      "Packing menganggur 1 jam 20 menit dari 3 jam terlihat kamera.",
    ]);
  });

  it("kamera mati tetap dilaporkan, tetapi tidak saat toko tutup", async () => {
    const { POST } = await import("@/app/api/cctv/events/route");
    const empty = report({ has_events: false, admins: [], packing: [], packing_unnamed: { seen_seconds: 0, idle_seconds: 0 }, storefront_total: 0 });
    const post = () => POST(new Request("http://localhost/api/cctv/events", { method: "POST", headers: { "X-CCTV-Token": "token" }, body: JSON.stringify({ event_id: "x", event_type: "people_daily_report", title: "Laporan CCTV jam 11.00", data: empty }) }));
    nota.rows = [];
    expect(await (await post()).json()).toMatchObject({ status: "skipped" });
    expect(push.sent).toHaveLength(0);
    nota.rows = [{ items: [] }];
    await post();
    expect(push.sent[0].payload.body).toBe("CCTV belum mengirim data hari ini. Cek komputer toko dan internetnya.\nNota: 1.");
  });
});
