import { describe, expect, it, vi } from "vitest";

const sent: { roles: readonly string[]; payload: { title: string; body: string; url: string } }[] = [];
vi.mock("server-only", () => ({}));
vi.mock("@/lib/push/send", () => ({ sendPushToRoles: vi.fn(async (roles: readonly string[], payload: { title: string; body: string; url: string }) => { sent.push({ roles, payload }); return { devices: 1, sent: 1, removed: 0, failures: [] }; }) }));
vi.mock("@/lib/db/prisma", () => ({ prisma: { salesRecord: { findUnique: vi.fn(async () => ({ transactionNumber: "W-1228-003", customerName: "Bu Ratna", isTestTransaction: false, approvalStatus: "approved" })), findMany: vi.fn(async () => [{ id: "s-1", transactionNumber: "W-1228-003", customerName: "Bu Ratna" }]) } } }));

describe("push sudah dibayar", () => {
  it("ke Admin dan packing, tanpa nominal", async () => {
    vi.stubEnv("PUSH_ENABLED", "true");
    vi.stubEnv("VAPID_PUBLIC_KEY", "x");
    vi.stubEnv("VAPID_PRIVATE_KEY", "y");
    const { notifyPaymentVerified, paymentVerifiedMessage } = await import("@/lib/push/notify");
    expect(paymentVerifiedMessage({ transactionNumber: "W-1228-003", customerName: "Bu Ratna" }).body).toBe("W-1228-003 - Bu Ratna - transfer terverifikasi");
    await notifyPaymentVerified("s-1");
    // Uang masuk cocok: hanya Admin. Tim packing baru dikabari setelah Admin konfirmasi.
    expect(sent).toHaveLength(1);
    expect(sent[0].roles).toEqual(["ADMIN"]);
    expect(sent[0].payload.url).toBe("/sudah-dibayar");
    const { notifyReadyToShip } = await import("@/lib/push/notify");
    await notifyReadyToShip(["s-1"]);
    expect(sent[1].roles).toEqual(["DELIVERY_DRIVER"]);
    expect(sent[1].payload).toMatchObject({ title: "Siap dikirim", url: "/delivery-orders/siap-dikirim" });
    expect(sent.every((m) => !/Rp/.test(m.payload.body))).toBe(true);
  });
});
