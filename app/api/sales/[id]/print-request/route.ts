import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { getSalesRecordForUser } from "@/lib/sales/access";
import { printNeedsApproval, requestPrintApproval } from "@/lib/sales/printApproval";

/** Admin minta izin Owner untuk mencetak nota lama. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (user.id === "unauthenticated") return NextResponse.json({ success: false, message: "Silakan login." }, { status: 401 });
  const { id } = await params;
  const sale = await getSalesRecordForUser(id, user);
  if (!sale) return NextResponse.json({ success: false, message: "Nota tidak ditemukan." }, { status: 404 });
  if (!(await printNeedsApproval(user, sale))) return NextResponse.json({ success: true, data: { needed: false } });
  const result = await requestPrintApproval(user, sale);
  return NextResponse.json({ success: true, data: { needed: true, ...result } });
}
