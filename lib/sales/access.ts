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

/** Daftar Admin dikosongkan setiap hari pukul 17.30 WIB. */
export const ADMIN_HISTORY_RESET = { hour: 17, minute: 30 } as const;

/** Awal periode yang terlihat Admin: pukul 17.30 WIB terakhir yang sudah lewat. */
export function adminHistoryWindowStart(now = new Date()): Date {
  const [year, month, day] = jakartaDateKey(now).split("-").map(Number);
  // 17.30 WIB = 10.30 UTC.
  const todayReset = new Date(Date.UTC(year, month - 1, day, ADMIN_HISTORY_RESET.hour - 7, ADMIN_HISTORY_RESET.minute));
  return now.getTime() >= todayReset.getTime() ? todayReset : new Date(todayReset.getTime() - 24 * 60 * 60 * 1000);
}

/** Filter Riwayat/Draft untuk user ini: Admin hanya melihat nota sejak 17.30 WIB terakhir. */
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
