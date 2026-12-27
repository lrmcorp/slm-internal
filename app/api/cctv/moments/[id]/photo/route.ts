import { cctvPeopleRequest } from "@/lib/cctv/people";
import { rejectUnlessCctvOwner } from "@/lib/cctv/ownerGuard";

/** Foto toko lewat MKR supaya token CCTV tidak pernah sampai ke browser. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const rejected = await rejectUnlessCctvOwner();
  if (rejected) return rejected;
  const { id } = await params;
  const response = /^\d+$/.test(id) ? await cctvPeopleRequest(`moments/${id}/photo`, { headers: { Accept: "image/*" } }) : null;
  const type = response?.headers.get("content-type") ?? "";
  if (!response?.ok || !/^image\/(jpeg|png|webp)/.test(type)) return new Response(null, { status: 404 });
  return new Response(response.body, { headers: { "Content-Type": type, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
}
