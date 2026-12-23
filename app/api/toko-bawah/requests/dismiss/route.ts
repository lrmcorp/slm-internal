import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth/session";
import { dismissRequests, TokoBawahError } from "@/lib/tokoBawah/store";

const schema = z.object({ ids: z.array(z.string().min(1)).min(1).max(300) });

/** Owner: hapus pesanan dari daftar toko bawah karena bukan permintaan stok toko bawah. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (user.role !== "OWNER" && user.role !== "SUPERVISOR") {
    return NextResponse.json({ success: false, message: "Hanya owner yang bisa menghapus pesanan dari daftar." }, { status: 403 });
  }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "Pilih pesanan yang dihapus." }, { status: 400 });
  try {
    const count = await dismissRequests(parsed.data.ids);
    return NextResponse.json({ success: true, data: { count } });
  } catch (error) {
    return NextResponse.json({ success: false, message: error instanceof Error ? error.message : "Gagal." }, { status: error instanceof TokoBawahError ? error.status : 500 });
  }
}
