import { NextResponse } from "next/server";
import { cctvPeopleRequest } from "@/lib/cctv/people";
import { rejectUnlessCctvOwner } from "@/lib/cctv/ownerGuard";
import { STAFF_ROLES } from "@/lib/cctv/peopleFormat";

type Context = { params: Promise<{ id: string }> };

const fail = (message: string, status: number) => NextResponse.json({ success: false, message }, { status });

async function forward(id: string, init: RequestInit, failure: string) {
  const response = await cctvPeopleRequest(`staff/${id}`, init);
  if (!response) return fail("Server CCTV tidak terjangkau. Coba lagi sebentar lagi.", 502);
  if (response.status === 404) return fail("Wajah ini sudah dihapus. Muat ulang halaman.", 404);
  if (!response.ok) return fail(failure, 502);
  return NextResponse.json({ success: true, data: await response.json().catch(() => null) });
}

/** Owner memberi nama dan bagian. */
export async function PUT(request: Request, { params }: Context) {
  const rejected = await rejectUnlessCctvOwner();
  if (rejected) return rejected;
  const { id } = await params;
  if (!/^\d+$/.test(id)) return fail("Wajah tidak ditemukan.", 404);
  const body = (await request.json().catch(() => null)) as { name?: unknown; role?: unknown } | null;
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const role = typeof body?.role === "string" ? body.role : "";
  if (!name || name.length > 80) return fail("Isi nama, paling panjang 80 huruf.", 400);
  if (!Object.hasOwn(STAFF_ROLES, role)) return fail("Pilih bagian staf.", 400);
  return forward(id, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, role }) }, "Nama gagal disimpan.");
}

/** Menghapus wajah, foto, dan catatan orang itu dari server CCTV. */
export async function DELETE(_request: Request, { params }: Context) {
  const rejected = await rejectUnlessCctvOwner();
  if (rejected) return rejected;
  const { id } = await params;
  if (!/^\d+$/.test(id)) return fail("Wajah tidak ditemukan.", 404);
  return forward(id, { method: "DELETE" }, "Wajah gagal dihapus.");
}
