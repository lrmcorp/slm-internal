import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { can } from "@/lib/auth/roles";
import { listSalesReturns, createSalesReturn } from "@/lib/sales/returnStore";
import { SalesReturnSchema } from "@/lib/validation/salesReturnSchema";
import type { SalesReturnStatus } from "@prisma/client";

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (
    !can(user, "penjualan.manage") &&
    !can(user, "penjualan.create") &&
    !can(user, "accounting.view") &&
    !can(user, "tempo.view") &&
    !can(user, "tempo.view_due")
  ) {
    return NextResponse.json({ success: false, message: "Akses ditolak." }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const status = (searchParams.get("status") as SalesReturnStatus) || undefined;
  const salesRecordId = searchParams.get("salesRecordId") || undefined;
  const keyword = searchParams.get("keyword") || undefined;

  try {
    const returns = await listSalesReturns({ status, salesRecordId, keyword });
    if (can(user, "accounting.view")) return NextResponse.json({ success: true, data: returns });
    // Harga modal dan jurnal hanya untuk yang berwenang di akuntansi.
    const data = returns.map(({ journalEntry: _journal, totalCostPrice: _cogs, ...row }: any) => ({
      ...row, items: row.items?.map(({ unitCostPrice: _unit, totalCostPrice: _total, ...item }: any) => item)
    }));
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: error instanceof Error ? error.message : "Gagal memuat Retur Penjualan." },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!can(user, "penjualan.create") && !can(user, "penjualan.manage")) {
    return NextResponse.json({ success: false, message: "Akses ditolak." }, { status: 403 });
  }

  try {
    const json = await request.json();
    const validated = SalesReturnSchema.parse(json);
    const returnRecord = await createSalesReturn(validated, {
      id: user.id,
      name: user.name,
      role: user.role
    });
    return NextResponse.json({ success: true, data: returnRecord }, { status: 201 });
  } catch (error) {
    return NextResponse.json(
      { success: false, message: error instanceof Error ? error.message : "Gagal membuat Retur Penjualan." },
      { status: 400 }
    );
  }
}
