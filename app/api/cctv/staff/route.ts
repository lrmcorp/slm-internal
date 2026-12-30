import { NextResponse } from "next/server";
import { cctvPeopleRequest } from "@/lib/cctv/people";
import { rejectUnlessCctvOwner } from "@/lib/cctv/ownerGuard";
import { STAFF_ROLES } from "@/lib/cctv/peopleFormat";

const fail = (message: string, status: number) => NextResponse.json({ success: false, message }, { status });
const MAX_PHOTO = 4 * 1024 * 1024;

/** Owner mendaftarkan wajah karyawan dari foto. AI di server CCTV membacanya sekitar setengah menit kemudian. */
export async function POST(request: Request) {
  const rejected = await rejectUnlessCctvOwner();
  if (rejected) return rejected;
  const form = await request.formData().catch(() => null);
  const name = String(form?.get("name") ?? "").trim();
  const role = String(form?.get("role") ?? "");
  const photo = form?.get("photo");
  if (!name || name.length > 80) return fail("Pilih karyawan, atau isi nama paling panjang 80 huruf.", 400);
  if (!Object.hasOwn(STAFF_ROLES, role)) return fail("Pilih bagian staf.", 400);
  if (!(photo instanceof Blob) || !photo.size) return fail("Pilih foto wajah.", 400);
  if (photo.size > MAX_PHOTO) return fail("Foto terlalu besar, paling besar 4 MB.", 400);

  const body = new FormData();
  body.set("name", name);
  body.set("role", role);
  body.set("photo", photo, "wajah.jpg");
  const response = await cctvPeopleRequest("staff", { method: "POST", body });
  if (!response) return fail("Server CCTV tidak terjangkau. Coba lagi sebentar lagi.", 502);
  if (response.status === 405) return fail("Server CCTV belum diperbarui, jadi foto belum bisa didaftarkan.", 502);
  if (response.status === 422) return fail("Foto tidak bisa dibaca. Pakai foto JPG atau PNG.", 400);
  if (!response.ok) return fail("Foto gagal disimpan. Coba lagi.", 502);
  return NextResponse.json({ success: true }, { status: 201 });
}
