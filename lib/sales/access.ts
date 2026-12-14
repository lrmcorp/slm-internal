import "server-only";
import { can } from "@/lib/auth/roles";
import type { CurrentUser } from "@/lib/auth/session";
import type { Sale } from "@/lib/types/sales";
import { jakartaDateKey } from "@/lib/date/jakarta";
import { prisma } from "@/lib/db/prisma";
import type { TempoStatus } from "@prisma/client";
import {
  getSalesRecord,
  listSalesRecordsPage,
  type PaginatedSalesRecords,
  type SalesRecordFilters,
  type SalesRecordScope,
  saleMoment,
} from "./store";

type SalesListInput = {
  page?: number;
  pageSize?: number;
  filters?: SalesRecordFilters;
};

export function salesRecordScopeForUser(user: CurrentUser): SalesRecordScope | undefined {
  if (user.role === "OWNER") return undefined;
  return user.role === "ADMIN"
    ? { createdByUserId: user.id, includeSources: ["MJ"] }
    : undefined;
}

/** Admin (sales) hanya melihat penjualan hari ini di Riwayat Penjualan; lewat hari, tidak tampil lagi. */
export function salesHistoryTodayOnly(user: Pick<CurrentUser, "role">): boolean {
  return user.role === "ADMIN";
}

/** Hari Admin berganti setiap hari pukul 17.30 WIB. */
export const ADMIN_HISTORY_RESET = { hour: 17, minute: 30 } as const;
/** Berapa hari ke belakang yang masih terlihat lengkap oleh Admin (0 = hari ini saja). */
export const ADMIN_HISTORY_DAYS_BACK = 0;

/**
 * Awal periode yang terlihat Admin: pukul 00.00 WIB hari kemarin (H-1), dengan "hari ini" berganti pukul 17.30.
 * Mis. 9 Des 12.00 -> sejak 8 Des 00.00; 9 Des 17.30 -> sejak 9 Des 00.00.
 */
export function adminHistoryWindowStart(now = new Date()): Date {
  const untilMidnight = (24 - ADMIN_HISTORY_RESET.hour) * 60 - ADMIN_HISTORY_RESET.minute;
  const [year, month, day] = jakartaDateKey(new Date(now.getTime() + untilMidnight * 60_000)).split("-").map(Number);
  // 00.00 WIB = 17.00 UTC hari sebelumnya.
  return new Date(Date.UTC(year, month - 1, day - ADMIN_HISTORY_DAYS_BACK, -7, 0));
}

/** Filter Riwayat/Draft untuk user ini: Admin hanya melihat nota hari ini dan kemarin (hari berganti 17.30 WIB). */
export function salesHistoryFiltersForUser(user: Pick<CurrentUser, "role">, filters: SalesRecordFilters, now = new Date()): SalesRecordFilters {
  if (!salesHistoryTodayOnly(user)) return filters;
  return { ...filters, from: undefined, to: undefined, sinceAt: adminHistoryWindowStart(now).toISOString() };
}

/** Halaman detail/ubah penjualan: Admin hanya bisa membuka nota periode berjalan (halaman cetak tidak dibatasi di sini). */
export function isSaleInHistoryWindow(user: Pick<CurrentUser, "role">, sale: Pick<Sale, "transactionAt" | "saleDate" | "createdAt">, now = new Date()): boolean {
  return !salesHistoryTodayOnly(user) || saleMoment(sale) >= adminHistoryWindowStart(now).getTime();
}

const TEMPO_DONE: TempoStatus[] = ["paid", "cancelled", "written_off"];
/** Tempo yang baru lunas masih terlihat Admin selama ini setelah dilunasi, apa pun tanggal notanya. */
export const ADMIN_PAID_TEMPO_VISIBLE_MS = 24 * 60 * 60 * 1000;

/** Tempo tampil bagi Admin: belum lunas, atau lunas dalam 24 jam terakhir. Dibatalkan/dihapusbukukan tidak. */
export function isTempoVisibleToAdmin(tempo: { status: TempoStatus; updatedAt: Date }, now = new Date()): boolean {
  if (!TEMPO_DONE.includes(tempo.status)) return true;
  return tempo.status === "paid" && now.getTime() - tempo.updatedAt.getTime() <= ADMIN_PAID_TEMPO_VISIBLE_MS;
}

/**
 * Tempo untuk Riwayat Admin: yang belum lunas tetap tampil walau lewat H-1 (bahan tagihan); yang baru lunas
 * tampil 1 hari sejak dilunasi; setelah itu (atau bila dibatalkan/dihapusbukukan) tidak tampil lagi.
 */
export async function adminTempoVisibility(now = new Date()): Promise<{ open: string[]; done: string[] }> {
  const rows = await prisma.tempoReceivable.findMany({ select: { salesId: true, status: true, updatedAt: true } }).catch(() => []);
  const open: string[] = [];
  const done: string[] = [];
  for (const row of rows) (isTempoVisibleToAdmin(row, now) ? open : done).push(row.salesId);
  return { open, done };
}

/** Filter Riwayat Penjualan Admin: H-1 ditambah Tempo belum lunas / baru lunas, tanpa Tempo lain yang sudah selesai. */
export async function salesHistoryFiltersWithTempo(user: Pick<CurrentUser, "role">, filters: SalesRecordFilters, now = new Date()): Promise<SalesRecordFilters> {
  const base = salesHistoryFiltersForUser(user, filters, now);
  if (!salesHistoryTodayOnly(user)) return base;
  const tempo = await adminTempoVisibility(now);
  return { ...base, alsoIncludeIds: tempo.open, excludeIds: tempo.done };
}

/**
 * Riwayat Penjualan Admin: semua nota (tanggal berapa pun) tetap tampil, tetapi nota di luar periode aktif
 * (H-1, hari berganti 17.30) yang bukan Tempo belum lunas/baru lunas ditampilkan tanpa angka rupiah.
 */
export async function adminHistoryView(user: Pick<CurrentUser, "role">, filters: SalesRecordFilters): Promise<{ filters: SalesRecordFilters; isMasked: (sale: Pick<Sale, "id" | "transactionAt" | "saleDate" | "createdAt">) => boolean }> {
  if (!salesHistoryTodayOnly(user)) return { filters, isMasked: () => false };
  const now = new Date();
  const tempo = await adminTempoVisibility(now);
  const visibleTempo = new Set(tempo.open);
  return {
    filters: { ...filters, alsoIncludeIds: tempo.open },
    isMasked: (sale) => !visibleTempo.has(sale.id) && !isSaleInHistoryWindow(user, sale, now)
  };
}

/** Detail/ubah nota untuk Admin: periode H-1, Tempo belum lunas, atau Tempo yang lunas dalam 1 hari terakhir. */
export async function canOpenSaleInHistory(user: Pick<CurrentUser, "role">, sale: Pick<Sale, "id" | "transactionAt" | "saleDate" | "createdAt" | "approvalStatus">, now = new Date()): Promise<boolean> {
  if (!salesHistoryTodayOnly(user)) return true;
  // Draft tetap bisa dibuka dan dilanjutkan Admin berapa pun umurnya.
  if (sale.approvalStatus === "draft") return true;
  const tempo = await prisma.tempoReceivable.findUnique({ where: { salesId: sale.id }, select: { status: true, updatedAt: true } }).catch(() => null);
  if (tempo) return isTempoVisibleToAdmin(tempo, now);
  return isSaleInHistoryWindow(user, sale, now);
}

export function canViewSalesRecord(user: CurrentUser, sale: Sale): boolean {
  if (!can(user, "penjualan.create") && !can(user, "reports.view") && !can(user, "penjualan.manage")) return false;
  if (sale.source === "MJ") return true;
  return true;
}

export async function listSalesRecordsPageForUser(
  user: CurrentUser,
  input: SalesListInput = {},
): Promise<PaginatedSalesRecords> {
  const scope = salesRecordScopeForUser(user);
  // Tempo yang masih ditampilkan untuk Admin terlihat oleh semua Admin, siapa pun pembuat notanya.
  const includeIds = input.filters?.alsoIncludeIds;
  return listSalesRecordsPage({ ...input, scope: scope && includeIds?.length ? { ...scope, includeIds } : scope });
}

export async function getSalesRecordForUser(id: string, user: CurrentUser): Promise<Sale | undefined> {
  const sale = await getSalesRecord(id);
  return sale && canViewSalesRecord(user, sale) ? sale : undefined;
}
