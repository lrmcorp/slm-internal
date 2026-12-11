import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { decidePrintApproval } from "@/lib/sales/printApproval";

/** Owner menyetujui atau menolak izin cetak nota lama. Body: { action: "approve" | "reject" }. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (user.role !== "OWNER") return NextResponse.json({ success: false, message: "Hanya Owner." }, { status: 403 });
  const body = await request.json().catch(() => null) as { action?: string } | null;
  if (body?.action !== "approve" && body?.action !== "reject") return NextResponse.json({ success: false, message: "Pilih setujui atau tolak." }, { status: 400 });
  try {
    const { id } = await params;
    await decidePrintApproval(id, body.action, user);
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ success: false, message: error instanceof Error ? error.message : "Gagal menyimpan keputusan." }, { status: 400 });
  }
}
