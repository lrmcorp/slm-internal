import { NextResponse } from "next/server";
import { can } from "@/lib/auth/roles";
import { getCurrentRole } from "@/lib/auth/session";
import { QuickExpenseError, createQuickExpense } from "@/lib/expenses/quickExpense";

/** Uang kecil dari sales: { purpose, amount }. */
export async function POST(request: Request) {
  if (!can(await getCurrentRole(), "pengeluaran.quick")) return NextResponse.json({ success: false, message: "Tidak punya akses Uang Kecil." }, { status: 403 });
  const body = await request.json().catch(() => null) as { purpose?: unknown; amount?: unknown } | null;
  try {
    const response = await createQuickExpense({ purpose: body?.purpose, amount: body?.amount });
    return NextResponse.json(response, { status: response.success ? 201 : 502 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Pengeluaran gagal disimpan.";
    return NextResponse.json({ success: false, message }, { status: error instanceof QuickExpenseError ? 400 : 500 });
  }
}
