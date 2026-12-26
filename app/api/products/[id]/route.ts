import { NextResponse } from "next/server";
import { barangSchema } from "@/lib/validation/barangSchema";
import { deactivateProduct, getProduct, updateProduct } from "@/lib/api/products";
import { can, primaryRole } from "@/lib/auth/roles";
import { getCurrentRole } from "@/lib/auth/session";
import { canListProducts } from "@/lib/auth/apiPermissions";
import { withoutCost } from "@/lib/inventory/costFields";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await getCurrentRole();
  const role = primaryRole(access);
  if (!canListProducts(access)) return NextResponse.json({ success: false, message: "Tidak punya akses melihat produk." }, { status: 403 });
  const { id } = await params;
  const response = await getProduct(id);
  // Harga modal hanya untuk role yang mengurus master barang / barang masuk, sama dengan modul inventory.
  const canSeeCost = can(access, "inventory.master") || can(access, "inventory.receive") || can(access, "stock.manage");
  return NextResponse.json(canSeeCost ? response : withoutCost(response), { status: response.success ? 200 : 404 });
}
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!can(await getCurrentRole(), "stock.manage")) return NextResponse.json({ success: false, message: "Tidak punya akses update Stock Barang." }, { status: 403 });
  const parsed = barangSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, message: "Mohon lengkapi data yang wajib diisi.", code: "VALIDATION", details: parsed.error.flatten() }, { status: 400 });
  const { id } = await params;
  const response = await updateProduct(id, parsed.data);
  return NextResponse.json(response, { status: response.success ? 200 : 502 });
}

export async function DELETE(_: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!can(await getCurrentRole(), "stock.manage")) return NextResponse.json({ success: false, message: "Tidak punya akses nonaktifkan Stock Barang." }, { status: 403 });
  const { id } = await params;
  const response = await deactivateProduct(id);
  return NextResponse.json(response, { status: response.success ? 200 : 502 });
}
