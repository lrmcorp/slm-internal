import { NextResponse } from "next/server";
import { z } from "zod";
import { BANK_PACKAGES } from "@/lib/bankNotifications/parse";
import { BankNotificationError, redeemPairingCode } from "@/lib/bankNotifications/store";

const schema = z.object({ code: z.string().min(1).max(40) });

/** HP penerima (tanpa login): tukar kode sekali pakai dengan token kirim-saja. Token tidak bisa membaca data apa pun. */
export async function POST(request: Request) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "Isi kode dari halaman Uang Masuk Bank." }, { status: 400 });
  try {
    const result = await redeemPairingCode(parsed.data.code);
    return NextResponse.json({ success: true, data: { ...result, packages: Object.keys(BANK_PACKAGES) } });
  } catch (error) {
    if (error instanceof BankNotificationError) return NextResponse.json({ success: false, message: error.message }, { status: error.status });
    throw error;
  }
}
