import { inventoryRoute, parseBody, auditInventory } from "@/lib/inventory/http";
import { getProduct, updateProduct } from "@/lib/inventory/service";
import { productUpdateSchema } from "@/lib/inventory/validation";
import { deleteInventoryProduct } from "@/lib/inventory/productDelete";
import { InventoryError } from "@/lib/inventory/errors";
import { getCurrentUser } from "@/lib/auth/session";
import { hasRole } from "@/lib/auth/roles";

/** `id` boleh berupa ID lokal atau SKU. */
export const GET = inventoryRoute<{ id: string }>("inventory.stock.view", async (_request, _ctx, { id }) => getProduct(decodeURIComponent(id)));

export const PATCH = inventoryRoute<{ id: string }>("inventory.master", async (request, ctx, { id }) => {
  const product = await updateProduct(decodeURIComponent(id), await parseBody(request, productUpdateSchema));
  await auditInventory(ctx, product.id, `Ubah barang inventory ${product.sku}`, product);
  return product;
});

/** Hapus barang, khusus Super Admin. Barang yang pernah dipakai hanya dinonaktifkan. */
export const DELETE = inventoryRoute<{ id: string }>("inventory.master", async (_request, ctx, { id }) => {
  if (ctx.source !== "session" || !hasRole(await getCurrentUser(), "OWNER")) throw new InventoryError("FORBIDDEN", "Hanya Super Admin yang bisa menghapus barang.", 403);
  const result = await deleteInventoryProduct(decodeURIComponent(id));
  await auditInventory(ctx, result.sku, result.mode === "deleted" ? `Hapus barang ${result.sku}` : `Nonaktifkan barang ${result.sku} (punya riwayat)`, result);
  return result;
});
