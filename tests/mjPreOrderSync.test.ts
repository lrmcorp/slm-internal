import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const { upsert } = vi.hoisted(() => ({ upsert: vi.fn(async () => ({})) }));
vi.mock("@/lib/db/prisma", () => ({ prisma: { mjPreOrder: { upsert } } }));
import { mjPreOrderSyncSchema, parseMjPreOrderPayload, upsertMjPreOrders } from "@/lib/sales/mjPreOrders";
import { sortPreOrders, type PreOrderRow } from "@/lib/sales/preOrderList";

const order = {
  id: "mj-1", transactionNumber: "MJ-001", customerName: "Budi", customerPhone: null, dueDate: "2026-12-20",
  total: 1_000_000, dp: 350_000, remaining: 650_000, status: "menunggu" as const, createdByName: "Admin MJ",
  createdAt: "2026-12-17T03:00:00.000Z", items: [{ code: "A1", name: "Kuku", quantity: 2, unit: "Lusin", subtotal: 1_000_000 }]
};

describe("sinkron PO dari MJ", () => {
  it("menerima data PO yang valid dan menolak status asing", () => {
    expect(mjPreOrderSyncSchema.safeParse({ orders: [order] }).success).toBe(true);
    expect(mjPreOrderSyncSchema.safeParse({ orders: [{ ...order, status: "draft" }] }).success).toBe(false);
  });

  it("satu PO yang tidak valid dilewati, PO lain tetap disimpan", () => {
    const result = parseMjPreOrderPayload({ orders: [order, { ...order, id: "mj-2", customerName: "" }, { ...order, id: "mj-3", dpProofUrl: "/x.jpg" }] });
    expect(result).toEqual(expect.objectContaining({ ok: true, skipped: 1 }));
    expect(result.ok && result.orders.map((o) => o.id)).toEqual(["mj-1", "mj-3"]);
    expect(parseMjPreOrderPayload({ nope: 1 }).ok).toBe(false);
  });

  it("upsert per id penjualan MJ", async () => {
    await upsertMjPreOrders([order]);
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "mj-1" } }));
  });

  it("PO MJ dan AJ diurutkan bersama menurut deadline", () => {
    const row = (id: string, dueDate: string | null) => ({ id, dueDate, createdAt: "2026-12-01T00:00:00Z" }) as PreOrderRow;
    const sorted = sortPreOrders([row("a", null), row("b", "2026-12-20"), row("c", "2026-12-18")], "menunggu");
    expect(sorted.map((r) => r.id)).toEqual(["c", "b", "a"]);
  });
});
