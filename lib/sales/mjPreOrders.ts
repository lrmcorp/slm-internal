import "server-only";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";

const itemSchema = z.object({
  code: z.string().max(100),
  name: z.string().max(200).nullable().optional(),
  quantity: z.number().finite(),
  unit: z.string().max(50).nullable().optional(),
  subtotal: z.number().finite()
});

const orderSchema = z.object({
  id: z.string().trim().min(1).max(100),
  transactionNumber: z.string().max(100).nullable().optional(),
  customerName: z.string().trim().min(1).max(200),
  customerPhone: z.string().max(50).nullable().optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  total: z.number().finite().min(0),
  dp: z.number().finite().min(0),
  remaining: z.number().finite().min(0),
  status: z.enum(["menunggu", "lunas", "batal"]),
  createdByName: z.string().max(200),
  createdAt: z.string().datetime({ offset: true }),
  items: z.array(itemSchema).max(500)
});

export const mjPreOrderSyncSchema = z.object({ orders: z.array(orderSchema).max(1000) });

/** Baca kiriman MJ per PO: satu PO yang datanya tidak valid dilewati, PO lain tetap disimpan. */
export function parseMjPreOrderPayload(body: unknown): { ok: true; orders: MjPreOrderInput[]; skipped: number } | { ok: false } {
  const shape = z.object({ orders: z.array(z.unknown()).max(1000) }).safeParse(body);
  if (!shape.success) return { ok: false };
  const orders: MjPreOrderInput[] = [];
  let skipped = 0;
  for (const raw of shape.data.orders) {
    const parsed = orderSchema.safeParse(raw);
    if (parsed.success) orders.push(parsed.data);
    else skipped += 1;
  }
  return { ok: true, orders, skipped };
}
export type MjPreOrderInput = z.infer<typeof orderSchema>;

/** Simpan salinan PO dari MJ. Idempoten: id = id penjualan MJ. */
export async function upsertMjPreOrders(orders: MjPreOrderInput[]) {
  for (const order of orders) {
    const data = {
      transactionNumber: order.transactionNumber ?? null,
      customerName: order.customerName,
      customerPhone: order.customerPhone ?? null,
      dueDate: order.dueDate ?? null,
      total: order.total,
      dp: order.dp,
      remaining: order.remaining,
      status: order.status,
      createdByName: order.createdByName,
      createdAt: new Date(order.createdAt),
      items: order.items.map((item) => ({ ...item, name: item.name ?? null, unit: item.unit ?? null }))
    };
    await prisma.mjPreOrder.upsert({ where: { id: order.id }, create: { id: order.id, ...data }, update: data });
  }
  return { saved: orders.length };
}
