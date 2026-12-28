import { describe, expect, it, vi } from "vitest";

const sent: { roles: readonly string[]; payload: { title: string; body: string; url: string } }[] = [];
vi.mock("server-only", () => ({}));
vi.mock("@/lib/push/send", () => ({ sendPushToRoles: vi.fn(async (roles: readonly string[], payload: { title: string; body: string; url: string }) => { sent.push({ roles, payload }); return { devices: 1, sent: 1, removed: 0, failures: [] }; }) }));
vi.mock("@/lib/db/prisma", () => ({ prisma: { salesRecord: { findUnique: vi.fn(async () => ({ transactionNumber: "W-1228-003", customerName: "Bu Ratna", isTestTransaction: false, approvalStatus: "approved" })) } } }));

describe("push uang masuk terverifikasi", () => {
  it("ke Admin dan packing, tanpa nominal", async () => {
    vi.stubEnv("PUSH_ENABLED", "true");
    vi.stubEnv("VAPID_PUBLIC_KEY", "x");
    vi.stubEnv("VAPID_PRIVATE_KEY", "y");
    const { notifyPaymentVerified, paymentVerifiedMessage } = await import("@/lib/push/notify");
    expect(paymentVerifiedMessage({ transactionNumber: "W-1228-003", customerName: "Bu Ratna" }).body).toBe("W-1228-003 - Bu Ratna - barang bisa dikirim");
    await notifyPaymentVerified("s-1");
    expect(sent).toHaveLength(1);
    expect(sent[0].roles).toEqual(["ADMIN", "DELIVERY_DRIVER"]);
    expect(sent[0].payload.url).toBe("/siap-dikirim");
    expect(sent[0].payload.body).not.toMatch(/Rp/);
  });
});
