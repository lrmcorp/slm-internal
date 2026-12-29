import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth/session";
import { BankNotificationError, reviewPaymentProof } from "@/lib/bankNotifications/store";
import { PublishDraftError } from "@/lib/sales/publishDraft";

const schema = z.object({ saleIds: z.array(z.string().trim().min(1).max(100)).min(1).max(20), approve: z.boolean() });

/** Hanya Owner: setujui atau tolak bukti bayar yang diunggah Admin. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (user.id === "unauthenticated") return NextResponse.json({ success: false, message: "Silakan login." }, { status: 401 });
  if (user.role !== "OWNER") return NextResponse.json({ success: false, message: "Hanya Owner yang bisa menyetujui bukti bayar." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "Data tidak valid." }, { status: 400 });
  try {
    const result = await reviewPaymentProof(parsed.data.saleIds, parsed.data.approve, { id: user.id, name: user.name });
    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    if (error instanceof BankNotificationError || error instanceof PublishDraftError) return NextResponse.json({ success: false, message: error.message }, { status: error.status });
    throw error;
  }
}
