import { authenticateMjRequest } from "@/lib/integrations/mj/auth";
import { MjIntegrationError, mjErrorResponse } from "@/lib/integrations/mj/errors";
import { parseMjPreOrderPayload, upsertMjPreOrders } from "@/lib/sales/mjPreOrders";

/** MJ mengirim salinan PO (baru, berubah, lunas, batal) supaya tampil di Daftar PO SLM. */
export async function PUT(request: Request) {
  try {
    await authenticateMjRequest(request, "mutation");
    const parsed = parseMjPreOrderPayload(await request.json().catch(() => null));
    if (!parsed.ok) throw new MjIntegrationError("VALIDATION_FAILED", "Data PO tidak valid.", 400);
    if (parsed.skipped) console.warn(`[mj-pre-orders] ${parsed.skipped} PO dilewati karena datanya tidak valid`);
    const result = await upsertMjPreOrders(parsed.orders);
    return Response.json({ success: true, data: { ...result, skipped: parsed.skipped } });
  } catch (error) {
    return mjErrorResponse(error);
  }
}
