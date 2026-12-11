import "server-only";
import { prisma } from "@/lib/db/prisma";
import type { CurrentUser } from "@/lib/auth/session";
import type { Sale } from "@/lib/types/sales";
import { canOpenSaleInHistory, salesHistoryTodayOnly } from "@/lib/sales/access";

/**
 * Izin cetak nota lama untuk Admin: nota di luar periode aktif (hari ini, hari berganti 17.30) yang bukan Tempo
 * belum/baru lunas hanya bisa dicetak setelah Owner menyetujui. Izin berlaku 24 jam sejak disetujui.
 * Disimpan di tabel ApprovalRequest (module "cetak_penjualan"), tanpa tabel baru.
 */
export const PRINT_APPROVAL_MODULE = "cetak_penjualan";
export const PRINT_APPROVAL_VALID_MS = 24 * 60 * 60 * 1000;

export type PrintApprovalRow = {
  id: string;
  saleId: string;
  status: "pending_approval" | "approved" | "rejected";
  requestedByName: string;
  createdAt: string;
  decidedAt: string | null;
  decidedByName: string | null;
  transactionNumber: string | null;
  customerName: string | null;
};

type SaleRef = Pick<Sale, "id" | "transactionAt" | "saleDate" | "createdAt">;

/** Admin butuh izin Owner untuk mencetak nota ini (nota lama). */
export async function printNeedsApproval(user: Pick<CurrentUser, "role">, sale: SaleRef): Promise<boolean> {
  if (!salesHistoryTodayOnly(user)) return false;
  return !(await canOpenSaleInHistory(user, sale));
}

export async function activePrintApproval(saleId: string, userId: string, now = new Date()) {
  const row = await prisma.approvalRequest.findFirst({
    where: { module: PRINT_APPROVAL_MODULE, entityId: saleId, createdByUserId: userId, status: "approved", approvedAt: { gte: new Date(now.getTime() - PRINT_APPROVAL_VALID_MS) } },
    orderBy: { approvedAt: "desc" }
  }).catch(() => null);
  return row;
}

/** true bila user boleh mencetak nota ini sekarang. */
export async function canPrintSale(user: Pick<CurrentUser, "id" | "role">, sale: SaleRef): Promise<boolean> {
  if (!(await printNeedsApproval(user, sale))) return true;
  return Boolean(await activePrintApproval(sale.id, user.id));
}

/** Status izin terakhir user ini untuk tiap nota (untuk tombol di Riwayat). */
export async function printApprovalStatusBySale(saleIds: string[], userId: string, now = new Date()): Promise<Record<string, "pending" | "approved">> {
  if (!saleIds.length) return {};
  const rows = await prisma.approvalRequest.findMany({
    where: { module: PRINT_APPROVAL_MODULE, entityId: { in: saleIds }, createdByUserId: userId, status: { in: ["pending_approval", "approved"] } },
    orderBy: { createdAt: "desc" }
  }).catch(() => []);
  const result: Record<string, "pending" | "approved"> = {};
  for (const row of rows) {
    if (result[row.entityId]) continue;
    if (row.status === "pending_approval") result[row.entityId] = "pending";
    else if (row.approvedAt && now.getTime() - row.approvedAt.getTime() <= PRINT_APPROVAL_VALID_MS) result[row.entityId] = "approved";
  }
  return result;
}

export async function requestPrintApproval(user: CurrentUser, sale: SaleRef & { transactionNumber?: string; customerName?: string }) {
  const existing = await prisma.approvalRequest.findFirst({
    where: { module: PRINT_APPROVAL_MODULE, entityId: sale.id, createdByUserId: user.id, status: "pending_approval" }
  });
  if (existing) return { id: existing.id, created: false };
  const row = await prisma.approvalRequest.create({
    data: {
      id: `PRA-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`,
      module: PRINT_APPROVAL_MODULE,
      entityId: sale.id,
      status: "pending_approval",
      createdByUserId: user.id,
      createdByNameSnapshot: user.name,
      createdByRoleSnapshot: user.role,
      createdAt: new Date()
    }
  });
  const { sendPushToRoles } = await import("@/lib/push/send");
  await sendPushToRoles(["OWNER"], {
    title: "Izin cetak nota",
    body: `${user.name} minta izin cetak nota ${sale.transactionNumber || ""} ${sale.customerName || ""}`.replace(/\s+/g, " ").trim(),
    url: "/penjualan/izin-cetak",
    tag: `izin-cetak-${row.id}`
  }).catch(() => undefined);
  return { id: row.id, created: true };
}

export async function decidePrintApproval(id: string, action: "approve" | "reject", owner: CurrentUser) {
  if (owner.role !== "OWNER") throw new Error("Hanya Owner yang dapat menyetujui izin cetak.");
  const row = await prisma.approvalRequest.findUnique({ where: { id } });
  if (!row || row.module !== PRINT_APPROVAL_MODULE) throw new Error("Permintaan izin cetak tidak ditemukan.");
  if (row.status !== "pending_approval") throw new Error("Permintaan ini sudah diputuskan.");
  const now = new Date();
  const updated = await prisma.approvalRequest.update({
    where: { id },
    data: action === "approve"
      ? { status: "approved", approvedByUserId: owner.id, approvedByNameSnapshot: owner.name, approvedAt: now }
      : { status: "rejected", rejectedByUserId: owner.id, rejectedByNameSnapshot: owner.name, rejectedAt: now }
  });
  const { sendPushToUser } = await import("@/lib/push/send");
  await sendPushToUser(row.createdByUserId, {
    title: action === "approve" ? "Izin cetak disetujui" : "Izin cetak ditolak",
    body: action === "approve" ? "Nota bisa dicetak dalam 24 jam." : "Owner menolak permintaan cetak nota.",
    url: "/penjualan",
    tag: `izin-cetak-${id}`
  }).catch(() => undefined);
  return updated;
}

/** Daftar permintaan izin cetak (Owner: semua; Admin: miliknya), terbaru dulu. */
export async function listPrintApprovals(input: { status?: "pending_approval" | "all"; userId?: string } = {}): Promise<PrintApprovalRow[]> {
  const rows = await prisma.approvalRequest.findMany({
    where: { module: PRINT_APPROVAL_MODULE, ...(input.status === "pending_approval" ? { status: "pending_approval" } : {}), ...(input.userId ? { createdByUserId: input.userId } : {}) },
    orderBy: { createdAt: "desc" },
    take: 100
  }).catch(() => []);
  const sales = rows.length
    ? await prisma.salesRecord.findMany({ where: { id: { in: rows.map((row) => row.entityId) } }, select: { id: true, transactionNumber: true, customerName: true } }).catch(() => [])
    : [];
  const byId = new Map(sales.map((sale) => [sale.id, sale]));
  return rows.map((row) => ({
    id: row.id,
    saleId: row.entityId,
    status: row.status as PrintApprovalRow["status"],
    requestedByName: row.createdByNameSnapshot,
    createdAt: row.createdAt.toISOString(),
    decidedAt: (row.approvedAt ?? row.rejectedAt)?.toISOString() ?? null,
    decidedByName: row.approvedByNameSnapshot ?? row.rejectedByNameSnapshot ?? null,
    transactionNumber: byId.get(row.entityId)?.transactionNumber ?? null,
    customerName: byId.get(row.entityId)?.customerName ?? null
  }));
}
