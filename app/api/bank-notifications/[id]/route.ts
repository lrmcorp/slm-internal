import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth/session";
import { BankNotificationError, ignoreNotification, matchToSale, reopenNotification } from "@/lib/bankNotifications/store";

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("match"), sale: z.string().trim().min(1).max(100) }),
  z.object({ action: z.literal("ignore") }),
  z.object({ action: z.literal("reopen") }),
]);

/** Owner: pasangkan notifikasi ke nota, abaikan, atau kembalikan ke "Perlu dicek". */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (user.role !== "OWNER") return NextResponse.json({ success: false, message: "Hanya untuk Owner." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "Aksi tidak dikenal." }, { status: 400 });
  const id = (await params).id;
  const actor = { id: user.id, name: user.name };
  try {
    if (parsed.data.action === "match") await matchToSale(id, parsed.data.sale, actor);
    else if (parsed.data.action === "ignore") await ignoreNotification(id, actor);
    else await reopenNotification(id);
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof BankNotificationError) return NextResponse.json({ success: false, message: error.message }, { status: error.status });
    throw error;
  }
}
