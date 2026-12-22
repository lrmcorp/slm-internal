import { authenticateMjRequest } from "@/lib/integrations/mj/auth";
import { MjIntegrationError, mjErrorResponse } from "@/lib/integrations/mj/errors";
import { cancelMjInvoice, findMjInvoice } from "@/lib/integrations/mj/service";
import { mjCancelSchema } from "@/lib/integrations/mj/validation";

export async function POST(request: Request, { params }: { params: Promise<{ external_reference: string }> }) {
  try {
    const principal = await authenticateMjRequest(request, "mutation");
    const parsed = mjCancelSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new MjIntegrationError("VALIDATION_FAILED", "Alasan cancel wajib diisi.", 400, parsed.error.flatten());
    const { external_reference } = await params;
    const row = await findMjInvoice(external_reference);
    const data = await cancelMjInvoice(row, parsed.data.reason, principal);
    void import("@/lib/tokoBawah/store").then(({ syncTokoBawahRequestsForSale }) => syncTokoBawahRequestsForSale(row.id)).catch(() => undefined);
    return Response.json({ success: true, data });
  } catch (error) { return mjErrorResponse(error); }
}
