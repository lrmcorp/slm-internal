import { authenticateMjRequest } from "@/lib/integrations/mj/auth";
import { MjIntegrationError, mjErrorResponse } from "@/lib/integrations/mj/errors";
import { mjPreOrderSyncSchema, upsertMjPreOrders } from "@/lib/sales/mjPreOrders";

/** MJ mengirim salinan PO (baru, berubah, lunas, batal) supaya tampil di Daftar PO SLM. */
export async function PUT(request: Request) {
  try {
    await authenticateMjRequest(request, "mutation");
    const parsed = mjPreOrderSyncSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new MjIntegrationError("VALIDATION_FAILED", "Data PO tidak valid.", 400, parsed.error.flatten());
    return Response.json({ success: true, data: await upsertMjPreOrders(parsed.data.orders) });
  } catch (error) {
    return mjErrorResponse(error);
  }
}
