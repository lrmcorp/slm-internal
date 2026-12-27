import { NextResponse } from "next/server";
import { cctvPeopleRequest } from "@/lib/cctv/people";
import { rejectUnlessCctvOwner } from "@/lib/cctv/ownerGuard";

const fail = (message: string, status: number) => NextResponse.json({ success: false, message }, { status });

/** Menghapus satu foto toko dari server CCTV. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const rejected = await rejectUnlessCctvOwner();
  if (rejected) return rejected;
  const { id } = await params;
  if (!/^\d+$/.test(id)) return fail("Foto tidak ditemukan.", 404);
  const response = await cctvPeopleRequest(`moments/${id}`, { method: "DELETE" });
  if (!response) return fail("Server CCTV tidak terjangkau. Coba lagi sebentar lagi.", 502);
  // Sudah terhapus lebih dulu: hasil akhirnya sama.
  if (!response.ok && response.status !== 404) return fail("Foto gagal dihapus.", 502);
  return NextResponse.json({ success: true });
}
