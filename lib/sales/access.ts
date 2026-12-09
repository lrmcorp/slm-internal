import "server-only";
import { can } from "@/lib/auth/roles";
import type { CurrentUser } from "@/lib/auth/session";
import type { Sale } from "@/lib/types/sales";
import { jakartaDateKey } from "@/lib/date/jakarta";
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
/** Berapa hari ke belakang yang masih terlihat Admin (1 = hari ini dan kemarin). */
export const ADMIN_HISTORY_DAYS_BACK = 1;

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

export function canViewSalesRecord(user: CurrentUser, sale: Sale): boolean {
  if (!can(user, "penjualan.create") && !can(user, "reports.view") && !can(user, "penjualan.manage")) return false;
  if (sale.source === "MJ") return true;
  return true;
}

export async function listSalesRecordsPageForUser(
  user: CurrentUser,
  input: SalesListInput = {},
): Promise<PaginatedSalesRecords> {
  return listSalesRecordsPage({ ...input, scope: salesRecordScopeForUser(user) });
}

export async function getSalesRecordForUser(id: string, user: CurrentUser): Promise<Sale | undefined> {
  const sale = await getSalesRecord(id);
  return sale && canViewSalesRecord(user, sale) ? sale : undefined;
}
